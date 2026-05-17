import crypto from "node:crypto";
import express from "express";
import { Queue } from "bullmq";
import { config } from "./config.js";
import { requireAuth, revokeSession, signSession, verifyPassword } from "./auth/auth.js";
import { borrowerScope, canReadAudit, canViewAggregateOnly, canWriteBorrowers, readableTenantIds } from "./auth/rbac.js";
import { collections } from "./db/collections.js";
import { mongo } from "./db/mongo.js";
import { writeAudit } from "./audit/audit.js";
import { maskingLevel, presentBorrower } from "./security/masking.js";
import { tokenizeDocument, tokenizeTextFromVault } from "./security/tokenization.js";
import { asyncHandler, errorHandler, HttpError } from "./http/errors.js";
import { tenantFromRequest } from "./http/context.js";
import { Role } from "./types.js";

const reportQueue = new Queue("reports", {
  connection: { host: config.redisHost, port: config.redisPort }
});

async function auditFailure(req: express.Request, tenantId: string, statusCode: number, reason: string) {
  await writeAudit(mongo.tenantDb(tenantId), {
    user: req.user,
    tenantId,
    method: req.method,
    endpoint: req.path,
    maskingLevel: req.user ? maskingLevel(req.user) : "masked",
    outcome: "failure",
    statusCode,
    reason
  });
}

async function assertTenantAccess(req: express.Request, tenantId: string) {
  if (!req.user) throw new HttpError(401, "unauthorized");
  const allowed = readableTenantIds(req.user, tenantId);
  if (allowed && allowed.length === 0) {
    await revokeSession(req.user, "cross-tenant access attempt");
    await collections.incidents(mongo.tenantDb(req.user.clientId)).insertOne({
      type: "cross_tenant_access",
      userId: req.user.userId,
      attemptedTenantId: tenantId,
      path: req.path,
      createdAt: new Date(),
      status: "manual_review"
    });
    await auditFailure(req, req.user.clientId, 403, "cross-tenant access attempt");
    throw new HttpError(403, "forbidden");
  }
}

export function createApp() {
  const app = express();
  app.use(express.json({ limit: "1mb" }));

  app.get("/health", asyncHandler(async (_req, res) => {
    await mongo.platformDb().command({ ping: 1 });
    res.json({ ok: true });
  }));

  app.post("/auth/login", asyncHandler(async (req, res) => {
    const { email, password = "password" } = req.body ?? {};
    const user = await collections.users(mongo.platformDb()).findOne({ email, status: "active" });
    if (!user || !(await verifyPassword(String(password), String(user.passwordHash)))) {
      return res.status(401).json({ error: "invalid credentials" });
    }
    const token = signSession({ userId: String(user.userId), role: user.role as Role, clientId: String(user.clientId) });
    res.json({ token, role: user.role, clientId: user.clientId });
  }));

  app.post("/webhooks/payment-gateway", asyncHandler(async (req, res) => {
    const reference = String(req.body.reference ?? "");
    const client = await collections.clients(mongo.platformDb()).findOne({ referencePrefix: reference.slice(0, 12) });
    const tenantId = client?.clientId ?? String(req.body.clientId ?? "");
    if (!tenantId) throw new HttpError(400, "unknown payment reference");
    const db = mongo.tenantDb(tenantId);
    await collections.payments(db).updateOne({ reference }, { $set: { status: req.body.status, gatewayReference: req.body.gatewayReference, updatedAt: new Date() } });
    await writeAudit(db, { tenantId, method: req.method, endpoint: req.path, maskingLevel: "masked", outcome: "success", statusCode: 202, resourceIds: [reference] });
    res.status(202).json({ accepted: true });
  }));

  app.use(requireAuth);

  app.get("/borrowers", asyncHandler(async (req, res) => {
    const tenantId = String(req.query.tenantId ?? req.tenantId);
    await assertTenantAccess(req, tenantId);
    const db = mongo.tenantDb(tenantId);
    if (!req.user) throw new HttpError(401, "unauthorized");

    if (canViewAggregateOnly(req.user)) {
      const byBucket = await collections.borrowers(db).aggregate([
        { $group: { _id: "$dpdBucket", count: { $sum: 1 }, outstandingAmount: { $sum: "$outstandingAmount" } } },
        { $sort: { _id: 1 } }
      ]).toArray();
      await writeAudit(db, { user: req.user, tenantId, method: req.method, endpoint: req.path, maskingLevel: "masked", outcome: "success", statusCode: 200 });
      return res.json({ aggregateOnly: true, byBucket });
    }

    const borrowers = await collections.borrowers(db)
      .find(borrowerScope(req.user))
      .limit(Math.min(Number(req.query.limit ?? 50), 100))
      .toArray();
    const data = await Promise.all(borrowers.map((b) => presentBorrower(db, req.user!, b)));
    await writeAudit(db, { user: req.user, tenantId, method: req.method, endpoint: req.path, maskingLevel: maskingLevel(req.user), outcome: "success", statusCode: 200, resourceIds: borrowers.map((b) => b.borrowerId) });
    res.json({ data });
  }));

  app.post("/borrowers", asyncHandler(async (req, res) => {
    const { tenantId, db } = tenantFromRequest(req);
    await assertTenantAccess(req, tenantId);
    if (!req.user || !canWriteBorrowers(req.user)) throw new HttpError(403, "forbidden");
    const now = new Date();
    const borrowerId = crypto.randomUUID();
    const doc = await tokenizeDocument(db, tenantId, {
      ...req.body,
      borrowerId,
      clientId: tenantId,
      assignedTo: req.body.assignedTo ?? req.user.userId,
      createdBy: req.user.userId,
      createdAt: now,
      updatedAt: now
    });
    await collections.borrowers(db).insertOne(doc);
    await writeAudit(db, { user: req.user, tenantId, method: req.method, endpoint: req.path, maskingLevel: maskingLevel(req.user), outcome: "success", statusCode: 201, resourceIds: [borrowerId] });
    res.status(201).json(await presentBorrower(db, req.user, doc));
  }));

  app.get("/borrowers/:id", asyncHandler(async (req, res) => {
    const { tenantId, db } = tenantFromRequest(req);
    await assertTenantAccess(req, tenantId);
    if (!req.user) throw new HttpError(401, "unauthorized");
    if (canViewAggregateOnly(req.user)) {
      await auditFailure(req, tenantId, 403, "client-viewer aggregate-only restriction");
      throw new HttpError(403, "aggregate access only");
    }
    const borrower = await collections.borrowers(db).findOne(borrowerScope(req.user, { borrowerId: req.params.id }));
    if (!borrower) {
      await auditFailure(req, tenantId, 404, "borrower not found or outside scope");
      throw new HttpError(404, "not found");
    }
    await writeAudit(db, { user: req.user, tenantId, method: req.method, endpoint: req.path, maskingLevel: maskingLevel(req.user), outcome: "success", statusCode: 200, resourceIds: [req.params.id] });
    res.json(await presentBorrower(db, req.user, borrower));
  }));

  app.put("/borrowers/:id", asyncHandler(async (req, res) => {
    const { tenantId, db } = tenantFromRequest(req);
    await assertTenantAccess(req, tenantId);
    if (!req.user || !canWriteBorrowers(req.user)) throw new HttpError(403, "forbidden");
    const existing = await collections.borrowers(db).findOne(borrowerScope(req.user, { borrowerId: req.params.id }));
    if (!existing) throw new HttpError(404, "not found");
    const update = await tokenizeDocument(db, tenantId, { ...req.body, updatedAt: new Date() });
    delete update.borrowerId;
    delete update.clientId;
    await collections.borrowers(db).updateOne({ borrowerId: req.params.id }, { $set: update });
    const saved = await collections.borrowers(db).findOne({ borrowerId: req.params.id });
    await writeAudit(db, { user: req.user, tenantId, method: req.method, endpoint: req.path, maskingLevel: maskingLevel(req.user), outcome: "success", statusCode: 200, resourceIds: [req.params.id] });
    res.json(await presentBorrower(db, req.user, saved ?? existing));
  }));

  app.get("/conversations/:borrowerId", asyncHandler(async (req, res) => {
    const { tenantId, db } = tenantFromRequest(req);
    await assertTenantAccess(req, tenantId);
    if (!req.user) throw new HttpError(401, "unauthorized");
    if (canViewAggregateOnly(req.user)) {
      await auditFailure(req, tenantId, 403, "client-viewer aggregate-only restriction");
      throw new HttpError(403, "aggregate access only");
    }
    const borrower = await collections.borrowers(db).findOne(borrowerScope(req.user, { borrowerId: req.params.borrowerId }), { projection: { borrowerId: 1 } });
    if (!borrower) throw new HttpError(404, "not found");
    const data = await collections.conversations(db).find({ borrowerId: req.params.borrowerId }).toArray();
    await writeAudit(db, { user: req.user, tenantId, method: req.method, endpoint: req.path, maskingLevel: "masked", outcome: "success", statusCode: 200, resourceIds: [req.params.borrowerId] });
    res.json({ data });
  }));

  app.post("/conversations/:borrowerId/messages", asyncHandler(async (req, res) => {
    const { tenantId, db } = tenantFromRequest(req);
    await assertTenantAccess(req, tenantId);
    if (!req.user) throw new HttpError(401, "unauthorized");
    const hour = new Date().getHours();
    const outbound = req.body.sender !== "borrower";
    if (outbound && (hour >= 20 || hour < 8)) throw new HttpError(409, "quiet hours");
    const safeText = await tokenizeTextFromVault(db, String(req.body.text ?? ""));
    await collections.conversations(db).updateOne(
      { borrowerId: req.params.borrowerId },
      {
        $push: { messages: { sender: req.body.sender ?? "agent", text: safeText, timestamp: new Date() } } as never,
        $set: { lastMessageAt: new Date() },
        $inc: { messageCount: 1 }
      },
      { upsert: true }
    );
    await writeAudit(db, { user: req.user, tenantId, method: req.method, endpoint: req.path, maskingLevel: "masked", outcome: "success", statusCode: 202, resourceIds: [req.params.borrowerId] });
    res.status(202).json({ accepted: true });
  }));

  app.post("/payments", asyncHandler(async (req, res) => {
    const { tenantId, db } = tenantFromRequest(req);
    await assertTenantAccess(req, tenantId);
    if (!req.user || !canWriteBorrowers(req.user)) throw new HttpError(403, "forbidden");
    const paymentId = crypto.randomUUID();
    await collections.payments(db).insertOne({ ...req.body, paymentId, clientId: tenantId, createdAt: new Date() });
    await writeAudit(db, { user: req.user, tenantId, method: req.method, endpoint: req.path, maskingLevel: "masked", outcome: "success", statusCode: 201, resourceIds: [paymentId] });
    res.status(201).json({ paymentId });
  }));

  app.get("/payments/:borrowerId", asyncHandler(async (req, res) => {
    const { tenantId, db } = tenantFromRequest(req);
    await assertTenantAccess(req, tenantId);
    if (!req.user) throw new HttpError(401, "unauthorized");
    if (canViewAggregateOnly(req.user)) {
      await auditFailure(req, tenantId, 403, "client-viewer aggregate-only restriction");
      throw new HttpError(403, "aggregate access only");
    }
    const data = await collections.payments(db).find({ borrowerId: req.params.borrowerId }).toArray();
    await writeAudit(db, { user: req.user, tenantId, method: req.method, endpoint: req.path, maskingLevel: "masked", outcome: "success", statusCode: 200, resourceIds: [req.params.borrowerId] });
    res.json({ data });
  }));

  app.get("/reports/compliance", asyncHandler(async (req, res) => {
    const { tenantId } = tenantFromRequest(req);
    await assertTenantAccess(req, tenantId);
    const job = await reportQueue.add("compliance", { tenantId, requestedBy: req.user?.userId });
    res.status(202).json({ jobId: job.id });
  }));

  app.get("/audit-logs", asyncHandler(async (req, res) => {
    const { tenantId, db } = tenantFromRequest(req);
    await assertTenantAccess(req, tenantId);
    if (!req.user || !canReadAudit(req.user)) throw new HttpError(403, "forbidden");
    const data = await collections.auditLogs(db).find({}).sort({ timestamp: -1 }).limit(100).toArray();
    res.json({ data });
  }));

  app.use(errorHandler);
  return app;
}

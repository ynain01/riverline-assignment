import { Queue, Worker } from "bullmq";
import { config } from "../config.js";
import { collections } from "../db/collections.js";
import { mongo } from "../db/mongo.js";
import { writeAudit } from "../audit/audit.js";

await mongo.connect();

const scheduledQueue = new Queue("scheduled", {
  connection: { host: config.redisHost, port: config.redisPort }
});

await scheduledQueue.add(
  "daily-overdue-scan",
  {},
  { repeat: { pattern: "0 0 * * *" }, jobId: "daily-overdue-scan" }
);

new Worker(
  "reports",
  async (job) => {
    const { tenantId, requestedBy } = job.data as { tenantId: string; requestedBy: string };
    const db = mongo.tenantDb(tenantId);
    const [borrowers, payments, quietHourMessages] = await Promise.all([
      collections.borrowers(db).countDocuments(),
      collections.payments(db).countDocuments(),
      collections.conversations(db).countDocuments({
        messages: {
          $elemMatch: {
            sender: "agent",
            $or: [
              { timestamp: { $regex: "T2[0-3]:" } },
              { timestamp: { $regex: "T0[0-7]:" } }
            ]
          }
        }
      })
    ]);
    const report = {
      jobId: job.id,
      tenantId,
      borrowers,
      payments,
      quietHourMessages,
      generatedAt: new Date()
    };
    await collections.reports(db).insertOne(report);
    await writeAudit(db, {
      tenantId,
      user: { userId: requestedBy, role: "engineer", clientId: tenantId, sessionId: "job" },
      method: "JOB",
      endpoint: "reports/compliance",
      maskingLevel: "masked",
      outcome: "success",
      statusCode: 200
    });
    return report;
  },
  { connection: { host: config.redisHost, port: config.redisPort } }
);

new Worker(
  "scheduled",
  async (job) => {
    if (job.name !== "daily-overdue-scan") return;
    const tenants = await collections.clients(mongo.platformDb()).find({ status: "active" }).toArray();
    for (const tenant of tenants) {
      const tenantId = String(tenant.clientId);
      const db = mongo.tenantDb(tenantId);
      const overdueCount = await collections.borrowers(db).countDocuments({
        status: "active",
        dpdBucket: { $in: ["60-90", "90-180", "180+"] }
      });
      await collections.reports(db).insertOne({
        type: "daily-overdue-scan",
        tenantId,
        overdueCount,
        generatedAt: new Date()
      });
      await writeAudit(db, {
        tenantId,
        user: { userId: "scheduler", role: "engineer", clientId: tenantId, sessionId: "scheduled" },
        method: "SCHEDULED_JOB",
        endpoint: "daily-overdue-scan",
        maskingLevel: "masked",
        outcome: "success",
        statusCode: 200
      });
    }
  },
  { connection: { host: config.redisHost, port: config.redisPort } }
);

console.log("worker listening for report jobs");

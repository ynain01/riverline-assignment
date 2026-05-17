import { Db } from "mongodb";
import { AuthUser, MaskingLevel } from "../types.js";
import { collections } from "../db/collections.js";

type AuditInput = {
  user?: AuthUser;
  tenantId: string;
  method: string;
  endpoint: string;
  resourceIds?: string[];
  maskingLevel: MaskingLevel;
  outcome: "success" | "failure";
  statusCode: number;
  reason?: string;
};

export async function writeAudit(tenantDb: Db, event: AuditInput) {
  await collections.auditLogs(tenantDb).insertOne({
    userId: event.user?.userId ?? "anonymous",
    role: event.user?.role ?? "anonymous",
    tenantId: event.tenantId,
    method: event.method,
    endpoint: event.endpoint.replace(/\d{10,12}/g, "[redacted]"),
    resourceIds: event.resourceIds ?? [],
    maskingLevel: event.maskingLevel,
    outcome: event.outcome,
    statusCode: event.statusCode,
    reason: event.reason,
    timestamp: new Date()
  });
}

export async function createAuditIndexes(tenantDb: Db) {
  await collections.auditLogs(tenantDb).createIndex({ timestamp: -1 });
  await collections.auditLogs(tenantDb).createIndex({ userId: 1, timestamp: -1 });
}

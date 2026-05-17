import { Request } from "express";
import { Db } from "mongodb";
import { mongo } from "../db/mongo.js";
import { HttpError } from "./errors.js";

export function tenantFromRequest(req: Request): { tenantId: string; db: Db } {
  const tenantId = String(req.query.tenantId ?? req.tenantId ?? "");
  if (!tenantId) throw new HttpError(400, "tenant required");
  return { tenantId, db: mongo.tenantDb(tenantId) };
}

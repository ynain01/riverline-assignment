import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { NextFunction, Request, Response } from "express";
import { config } from "../config.js";
import { collections } from "../db/collections.js";
import { mongo } from "../db/mongo.js";
import { AuthUser, Role } from "../types.js";

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      tenantId?: string;
    }
  }
}

export async function hashPassword(password: string) {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password: string, hash: string) {
  return bcrypt.compare(password, hash);
}

export function signSession(user: Omit<AuthUser, "sessionId">) {
  const sessionId = crypto.randomUUID();
  return jwt.sign({ ...user, sessionId }, config.jwtSecret, { expiresIn: "8h" });
}

function decodeToken(token: string): AuthUser {
  const payload = jwt.verify(token, config.jwtSecret) as AuthUser;
  if (!payload.userId || !payload.role || !payload.clientId || !payload.sessionId) {
    throw new Error("invalid token");
  }
  return payload;
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  try {
    const header = req.header("authorization") ?? "";
    const [, token] = header.match(/^Bearer (.+)$/i) ?? [];
    if (!token) return res.status(401).json({ error: "missing bearer token" });
    const user = decodeToken(token);
    const revoked = await collections.revokedSessions(mongo.platformDb()).findOne({ sessionId: user.sessionId });
    if (revoked) return res.status(401).json({ error: "session revoked" });
    req.user = user;
    req.tenantId = user.clientId;
    next();
  } catch {
    res.status(401).json({ error: "invalid bearer token" });
  }
}

export function requireRole(...roles: Role[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) return res.status(403).json({ error: "forbidden" });
    next();
  };
}

export async function revokeSession(user: AuthUser, reason: string) {
  await collections.revokedSessions(mongo.platformDb()).insertOne({
    sessionId: user.sessionId,
    userId: user.userId,
    reason,
    revokedAt: new Date()
  });
}

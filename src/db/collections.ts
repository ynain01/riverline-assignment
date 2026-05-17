import { Db } from "mongodb";

export const collections = {
  clients: (db: Db) => db.collection("clients"),
  users: (db: Db) => db.collection("users"),
  revokedSessions: (db: Db) => db.collection("revoked_sessions"),
  tokenVault: (db: Db) => db.collection("token_vault"),
  borrowers: (db: Db) => db.collection("borrowers"),
  conversations: (db: Db) => db.collection("conversations"),
  payments: (db: Db) => db.collection("payments"),
  auditLogs: (db: Db) => db.collection("audit_logs"),
  incidents: (db: Db) => db.collection("incidents"),
  reports: (db: Db) => db.collection("reports")
};

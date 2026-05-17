import { Db, MongoClient } from "mongodb";
import { config } from "../config.js";

const TENANT_DB_PREFIX = "tenant_";
const MAX_TENANT_DBS = 9;

export class MongoRegistry {
  private client: MongoClient;
  private tenantDbs = new Map<string, Db>();

  constructor(uri = config.mongoUri) {
    this.client = new MongoClient(uri, { maxPoolSize: 10 });
  }

  async connect() {
    await this.client.connect();
    return this;
  }

  async close() {
    await this.client.close();
  }

  platformDb() {
    return this.client.db("platform");
  }

  tenantDb(clientId: string) {
    if (!/^[a-zA-Z0-9_-]+$/.test(clientId)) {
      throw new Error("invalid tenant id");
    }

    const cached = this.tenantDbs.get(clientId);
    if (cached) return cached;

    if (this.tenantDbs.size >= MAX_TENANT_DBS) {
      const oldest = this.tenantDbs.keys().next().value;
      if (oldest) this.tenantDbs.delete(oldest);
    }

    const db = this.client.db(`${TENANT_DB_PREFIX}${clientId}`);
    this.tenantDbs.set(clientId, db);
    return db;
  }
}

export const mongo = new MongoRegistry();

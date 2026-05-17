import { collections } from "../db/collections.js";
import { mongo } from "../db/mongo.js";
import { loadSeed } from "./seed.js";

type AnyDoc = Record<string, unknown>;

async function rollback() {
  await mongo.connect();
  const clients = await loadSeed<AnyDoc>("clients");
  for (const client of clients) {
    await mongo.tenantDb(String(client.clientId)).dropDatabase();
  }
  await collections.clients(mongo.platformDb()).deleteMany({});
  await collections.users(mongo.platformDb()).deleteMany({});
  await mongo.close();
  console.log("rolled back tenant and platform seed data");
}

rollback().catch(async (err) => {
  console.error(err instanceof Error ? err.message : err);
  await mongo.close();
  process.exit(1);
});

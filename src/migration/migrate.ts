import { createAuditIndexes } from "../audit/audit.js";
import { hashPassword } from "../auth/auth.js";
import { collections } from "../db/collections.js";
import { mongo } from "../db/mongo.js";
import { buildKnownPiiTextTokenizer, tokenizeDocument } from "../security/tokenization.js";
import { loadSeed } from "./seed.js";

type AnyDoc = Record<string, unknown>;

async function migrateTenant(client: AnyDoc, all: Record<string, AnyDoc[]>) {
  const clientId = String(client.clientId);
  const db = mongo.tenantDb(clientId);
  await db.dropDatabase();
  await createAuditIndexes(db);

  const borrowers = [];
  for (const doc of all.borrowers.filter((row) => row.clientId === clientId)) {
    borrowers.push(await tokenizeDocument(db, clientId, doc));
  }
  if (borrowers.length > 0) await collections.borrowers(db).insertMany(borrowers);

  const tenantConversations = all.conversations.filter((row) => row.clientId === clientId);
  if (tenantConversations.length > 0) {
    const tenantBorrowerSource = all.borrowers.filter((row) => row.clientId === clientId);
    const tokenizeText = buildKnownPiiTextTokenizer(clientId, tenantBorrowerSource);
    await collections.conversations(db).insertMany(
      tenantConversations.map((doc) => ({
        ...doc,
        messages: Array.isArray(doc.messages)
          ? doc.messages.map((message) => ({
              ...message,
              text: tokenizeText(String(message.text ?? ""))
            }))
          : [],
        migratedAt: new Date()
      }))
    );
  }

  const tenantPayments = all.payments.filter((row) => row.clientId === clientId);
  if (tenantPayments.length > 0) {
    await collections.payments(db).insertMany(tenantPayments.map((doc) => ({ ...doc, migratedAt: new Date() })));
  }

  const tenantAccessLogs = all.access_logs.filter((row) => row.clientId === clientId);
  if (tenantAccessLogs.length > 0) {
    await collections.auditLogs(db).insertMany(tenantAccessLogs.map((doc) => ({ ...doc, migratedAt: new Date() })));
  }

  await collections.borrowers(db).createIndex({ borrowerId: 1 }, { unique: true });
  await collections.borrowers(db).createIndex({ assignedTo: 1, borrowerId: 1 });
  await collections.conversations(db).createIndex({ borrowerId: 1 });
  await collections.payments(db).createIndex({ borrowerId: 1 });
  await collections.payments(db).createIndex({ reference: 1 });
}

export async function migrate() {
  await mongo.connect();
  const [clients, users, borrowers, conversations, payments, access_logs] = await Promise.all([
    loadSeed<AnyDoc>("clients"),
    loadSeed<AnyDoc>("users"),
    loadSeed<AnyDoc>("borrowers"),
    loadSeed<AnyDoc>("conversations"),
    loadSeed<AnyDoc>("payments"),
    loadSeed<AnyDoc>("access_logs")
  ]);

  const platform = mongo.platformDb();
  await collections.clients(platform).deleteMany({});
  await collections.users(platform).deleteMany({});
  await collections.revokedSessions(platform).deleteMany({});
  await collections.incidents(platform).deleteMany({});

  await collections.clients(platform).insertMany(
    clients.map((client) => ({
      ...client,
      referencePrefix: `PAY-${String(client.clientId).slice(0, 8)}`
    }))
  );

  const passwordHash = await hashPassword("password");
  await collections.users(platform).insertMany(users.map((user) => ({ ...user, passwordHash })));
  await collections.users(platform).createIndex({ email: 1 }, { unique: true });
  await collections.clients(platform).createIndex({ clientId: 1 }, { unique: true });

  const all = { borrowers, conversations, payments, access_logs };
  for (const client of clients) {
    await migrateTenant(client, all);
  }

  console.log(`migrated ${clients.length} tenants, ${borrowers.length} borrowers`);
  await mongo.close();
}

if (process.argv[1]?.endsWith("migrate.ts") || process.argv[1]?.endsWith("migrate.js")) {
  migrate().catch(async (err) => {
    console.error(err instanceof Error ? err.message : err);
    await mongo.close();
    process.exit(1);
  });
}

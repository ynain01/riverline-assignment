# Secure Multi-Tenant Collections Platform

This is a Node.js/TypeScript implementation of the backend platform assessment. It replaces the seed data's shared-database model with database-scoped tenant isolation, custom RBAC, tenant-scoped PII tokenization, audit logging, migration tooling, and BullMQ-based async processing.

## Quick Start

```bash
docker compose up --build
```

This starts MongoDB, Redis, the API, and the BullMQ worker. The API runs on `http://localhost:3000`. Startup runs the migration automatically and loads the seed data into separate tenant databases.

Seed users use the local assessment password:

```text
password
```

Example login:

```bash
curl -s -X POST http://localhost:3000/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"manoj.bose@gmail.com","password":"password"}'
```

## What Was Built

- **Tenant isolation:** each client is migrated into its own MongoDB database named `tenant_<clientId>`.
- **Platform database:** shared operational metadata only: tenants, users, revoked sessions, and incident records.
- **Custom auth/RBAC:** JWT sessions plus hand-written role checks. No auth or authorization framework is used.
- **Counselor data-layer scope:** debt counselors query borrowers with `assignedTo: userId` in the Mongo filter.
- **PII tokenization:** phone, Aadhaar, PAN, email, bank account, and names are tokenized per tenant.
- **Reversible PII:** original values are stored in a per-tenant `token_vault`, separate from borrower documents.
- **Role-based masking:** admins get full PII, counselors get name/phone only, engineers and viewers get masked or aggregate data.
- **Audit trail:** successful and failed data access attempts are written to tenant-local audit logs.
- **Breach response:** cross-tenant attempts revoke the session, write an incident, and audit the failure.
- **Async processing:** compliance reports use BullMQ with tenant context in the job payload.
- **Scheduled processing:** the worker registers a daily overdue scan and iterates active tenants explicitly.
- **Webhook processing:** payment webhook resolves tenant context from payment reference/client hint, not JWT auth.
- **Migration and rollback:** scripts ingest the seed data, split tenants, tokenize PII, and can drop generated local data.

## Architecture

The system uses one MongoDB client with `maxPoolSize: 10`. Tenant database handles are resolved by tenant ID and cached over the same pool, so the app does not open one connection per request.

```text
platform
  clients
  users
  revoked_sessions
  incidents

tenant_client_sunrise_001
  borrowers
  conversations
  payments
  audit_logs
  token_vault
  reports

tenant_client_metro_002
  ...

tenant_client_digital_003
  ...
```

More detail is in [docs/architecture.md](docs/architecture.md).

## API Surface

Implemented endpoints:

```text
POST /auth/login
GET  /health
POST /borrowers
GET  /borrowers
GET  /borrowers/:id
PUT  /borrowers/:id
GET  /conversations/:borrowerId
POST /conversations/:borrowerId/messages
POST /payments
GET  /payments/:borrowerId
GET  /reports/compliance
POST /webhooks/payment-gateway
GET  /audit-logs
```

Most tenant-scoped authenticated endpoints accept `tenantId` as a query parameter. Tenant-bound roles can only use their own tenant. Admin and engineer can request other tenants according to their role permissions.

## Local Commands

Run outside Docker if Node/npm are available:

```bash
npm install
npm run build
npm run migrate
npm run dev
```

Run tests:

```bash
npm test
```

Rollback local migrated data:

```bash
npm run rollback
```

Stop Docker services:

```bash
docker compose down
```

## Verification Performed

The following were verified locally through Docker:

- `docker compose build` completes and TypeScript compiles.
- `docker compose up -d --force-recreate` starts MongoDB, Redis, API, and worker.
- Migration logs: `migrated 3 tenants, 2013 borrowers`.
- `GET /health` returns `{"ok":true}`.
- Admin login succeeds with seed credentials.
- Admin borrower listing returns detokenized PII.
- Direct Mongo inspection shows stored borrower PII is tokenized.
- Unauthenticated payment webhook returns `202`.
- Migrated conversation text no longer contains the sampled plaintext phone value.
- `npm test` passes in a Node Docker container.

## Tests

Current tests cover:

- deterministic tokenization within a tenant
- different tokens across tenants
- format preservation for phone, Aadhaar, and PAN
- counselor query scoping
- tenant-bound role cross-tenant denial

The test suite is intentionally small but focused on the security primitives. With more time, I would add adversarial integration tests for each API role, audit logging on failures, webhook tenant resolution, and simulated tenant database outage.

## Tradeoffs And Limitations

- Tokenization is deterministic HMAC-derived tokenization with a vault, not a full production FPE system.
- Audit append-only behavior is enforced by application design, not MongoDB role permissions.
- The local Docker setup uses one MongoDB container, so it does not physically model a single tenant database outage.
- Migration is production-designed in the docs as dual-write/cutover, but the local script performs a clean local rebuild for repeatable assessment setup.
- Webhook signature verification is not implemented; the assessment focus here is tenant context propagation.

See [docs/decision-journal.md](docs/decision-journal.md) for the decision log and wrong turns.

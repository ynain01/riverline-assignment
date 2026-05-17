# Architecture

This implementation uses a small platform database plus one MongoDB database per tenant. The platform database stores tenant registry, users, revoked sessions, and incident metadata. Borrowers, conversations, payments, audit logs, reports, and the token vault live in `tenant_<clientId>` databases, so a request must resolve a tenant before it can access borrower data.

## Tenant Isolation

HTTP auth produces a `userId`, `role`, `clientId`, and `sessionId` from a signed JWT. Tenant selection then happens before repository access. Client-bound roles can only use their own `clientId`; admin and engineer may pass `tenantId` for support workflows. A cross-tenant attempt from a tenant-bound user revokes the session, writes an incident, and audits the failure.

The Mongo client uses one process-level connection pool capped at 10 connections. Tenant database handles are cached namespaced handles over that pool, not new sockets per request. If one tenant operation fails, the error is returned for that tenant request without changing the database handle used by other tenants.

## PII Tokenization

PII fields are replaced during migration and writes. Tokens are deterministic HMAC-derived values using a tenant-derived key, so the same value is stable inside one tenant and different in another tenant. Phone, Aadhaar, PAN, and bank account tokens preserve their basic formats. Email keeps an email shape. Original values are kept in a per-tenant `token_vault` collection, separate from borrower documents, to support reversible display for authorized roles.

Admin receives detokenized PII. Debt counselors receive detokenized name and phone only for assigned borrowers. Engineer and client-viewer responses are masked or aggregated.

## Access Control

RBAC is implemented directly in code. Counselors are scoped at the Mongo query layer by adding `assignedTo: userId`; if they request a borrower outside that assignment, the query does not touch unrelated counselor records and the endpoint returns a denied/not-found response with an audit record. Client viewers receive aggregate borrower summaries rather than row-level PII-bearing records.

## Async Context

BullMQ jobs carry `tenantId` in the job payload. The worker resolves `tenant_<clientId>` before reading data and writes reports back to that tenant database. A repeatable scheduled job runs a daily overdue scan by loading active tenants from the platform registry and resolving each tenant database independently. The payment webhook is intentionally outside JWT auth; it resolves tenant context from the payment reference/client hint, then processes only that tenant database.

## Migration

`npm run migrate` loads the shared seed files, drops/recreates tenant databases for a clean local migration, tokenizes borrower PII, inserts tenant-owned collections, and creates indexes. Rollback drops tenant databases and platform seed records. For a production zero-downtime migration, the same batch copy would run into new tenant databases while dual-writing new changes; after verification counts and hashes pass, traffic would switch tenant-by-tenant. Rollback would point traffic back to the shared source until the cutover is accepted.

Conversation messages are also scanned for known borrower PII during migration and new message writes. The scan replaces known phone, Aadhaar, PAN, email, and name tokens using the tenant tokenization scheme. This is deliberately simple and explainable; a production system would use a stronger PII detection pipeline plus reviewed key management.

## Remaining Limitations

The implementation demonstrates the architecture and critical controls, but it is not a fully hardened production service. Audit append-only behavior is enforced by application design rather than database user permissions. Single-tenant database failure is documented by design, but the local Docker setup uses one MongoDB container, so physically taking down only one tenant database is not modeled. The test suite covers tokenization and RBAC helpers; broader adversarial integration tests should be added before calling this production-ready.

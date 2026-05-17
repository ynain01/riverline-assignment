# Decision Journal

## Separate tenant DBs, shared platform DB

I kept user/session/client registry data in `platform` and borrower data in physical tenant databases. Alternative: put users in each tenant DB too. I rejected that for this assessment because admins and engineers need cross-tenant login without scanning tenant databases.

## Simple HMAC tokenization over FPE library

I first wanted a format-preserving encryption package. That would be nicer cryptographically, but it also adds an explainability burden and dependency risk. I used deterministic HMAC-derived tokens plus a vault for reversibility. This is not perfect FPE for every real-world edge case, but it demonstrates tenant-scoped consistency, reversibility, and masking clearly.

## Query-layer counselor scope

I initially thought about fetching by borrower ID and checking `assignedTo` afterward. That is easier, but it still touches a record the counselor should not be able to access. The implemented filter includes `assignedTo` in the Mongo query, so out-of-scope records are not read by counselor requests.

## What I did not build

I did not build a polished admin UI, refresh tokens, production key management, complete webhook signature verification, or database-enforced append-only audit permissions. The assessment is backend/security focused, and those additions would distract from proving tenant isolation, RBAC, tokenization, migration, and audit behavior.

## Known follow-up

The migration rollback is local-assessment friendly: it drops generated tenant databases. A real zero-downtime rollback would retain source shared DB state, dual-write offsets, and reconciliation manifests for tenant-by-tenant cutback.

I also changed direction on conversation tokenization. The first pass tokenized borrower documents only, but the seed conversations contain borrower PII inside free text. I added migration-time and write-time text tokenization, then optimized it after the first implementation was too slow for the migration-time target.

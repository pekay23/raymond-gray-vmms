# Reusable synthetic staging review

This is a disabled-by-default local candidate. It does not authorize hosted
changes. The existing finite pilot path remains separate.

## Boundaries

The owner SQL checks the exact isolated database, role marker, ledger and
checksums. Fixture changes use fixed synthetic identities, transactional audit
and idempotent receipts. The connector command contains individually valid
statements for a single owner transaction. Reject missing or mismatched
receipts. Never pass credentials through the connector.

The protected bootstrap creates a restricted role with NOLOGIN. Provider
origin validation requires a separate explicitly approved one-minute login,
a bounded request, a finally-path close and a zero-session check. There is no
automatic login retry. A failed drain or interrupted runner requires owner
review. Password expiry does not terminate existing sessions. Do not upload
the Worker if cleanup cannot be verified.

The separate window workflow requires exact verified source and protected
environment review. A protected environment variable supplies the independently
verified receipt, including operation ID, source SHA, resource ID, verification
time and actual role expiry. The owner must obtain these values from the
isolated owner transaction and independently check provider metadata. The
workflow rejects absent, stale or mismatched evidence and ends the UI window
before role expiry. An ordinary dispatch input cannot replace this evidence.
The protected environment must actually restrict who can set the variable
and approve the job. Remove the variable after the window.

## Recovery

Close the UI gate first, close role login and verify zero sessions with an
independently authorized owner connection. Retire the synthetic fixture and
reconcile Auth before decommission. If a provider request times out, its
outcome may be ambiguous. Independently inspect the exact Worker and
Hyperdrive inventory and role state before any retry. Retain audit. A pool
restart or session termination requires separate exact-scope approval.
Decommission only after verifying cloud removal, no active sessions and
retired fixtures. Remove temporary protected credentials after cleanup.

## Local evidence

Run the disposable PostgreSQL proof with
`node scripts/catchment-stage-postgres-proof.mjs --reusable --workerd` and
`VMMS_PG_BIN` pointing to local PostgreSQL binaries. The Workerd portion
exercises the existing catchment receiver. The reusable lifecycle exercises
real local PostgreSQL and mocked provider validation, including failure,
timeout and retained connections. It does not establish hosted acceptance.

The manual workflows require a separately configured protected environment,
exact verified SHA and explicit owner approval. No environment configuration,
provider operations or deployment is implied by these files.

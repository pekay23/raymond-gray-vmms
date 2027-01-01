# Staff UI partial bootstrap recovery

This is a code-only review candidate. It does not authorize a hosted pilot or
change the existing `codex/staff-ui-stage-bridge` candidate.

## Failure boundary

The bootstrap creates the restricted login and its grants transactionally, then
creates Hyperdrive and deploys a disabled Worker. A failure after the database
commit can leave a role and possibly a Hyperdrive without a Worker. The normal
retirement operation requires a deployed disabled Worker and cannot handle this
case. The bootstrap now marks the role with its exact source commit inside the
creation transaction.

## Guarded recovery

The separate `recover-partial` workflow operation requires the exact reviewed
SHA, the protected isolated owner URI, an explicit Hyperdrive ID (or `none`),
and confirmation that Auth is retired. It is restricted to the review branch
and designated workflow actor. It checks the fixed Cloudflare account, absence
of the Worker, absence of Auth pilot bindings and schedules, exact Hyperdrive
origin and disabled cache, and the exact database, owner, migration ledger,
restricted role attributes and source marker. The complete ordered migration
ledger and every checksum must match the reviewed manifest. It checks for
active role connections before deleting Hyperdrive and again in the database
transaction. The synthetic fixture must pass
its read-only retired-state check. The database transaction rechecks ownership,
requires no active role connections, and uses the existing narrowly scoped
queue-guard and grant removal SQL before dropping the role.

The operation deletes only the confirmed orphan Hyperdrive and the marked role.
It retains additive staging migrations and audit history. It does not modify
Auth, remove a deployed Worker, or activate a gate. A deployed disabled Worker
requires the normal retirement path. Unexpected state stops recovery for
independent review. If Hyperdrive deletion succeeds but database cleanup fails,
inspect the exact resources before seeking a separately authorized recovery
with `none`. Do not delete the protected owner secret until database cleanup
and resource absence are independently verified.

## Verification and release gates

The local tests cover exact metadata and role markers, wrong resources,
privileged roles, absent roles and active Auth schedules. The disposable
PostgreSQL full-ledger proof tests the marker against a real role and exercises
the existing restricted grant and revoke SQL. No hosted recovery is performed
by these tests. A new exact-head CI run and independent review are required
before any separately authorized hosted operation. The recovery workflow
requires a successful exact-SHA credential-free verification dispatch with
the verify job completed successfully. The candidate changes the
bootstrap source SHA, so Auth must pin the newly verified Hyperdrive ID and
pass its own exact-head checks before a future activation. Keep the owner URI
through verified VMMS retirement and the separate metadata-read token through
Auth retirement, then delete/revoke both through protected custody.

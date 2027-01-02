# Reusable synthetic staff staging

Status is code-only. No Worker, Hyperdrive, database, credential or hosted
configuration has been created or changed. This is not an activation approval.

## Owner control

`scripts/staff-ui-reusable-control.ts` constructs SQL for an independently
authorized owner connector. It never connects or handles passwords. The exact
staging database, owner, original bootstrap role marker, role attributes,
membership, complete ordered migration checksums, and session visibility are
checked inside a transaction under an advisory lock. The owner-only audit
records operation UUIDs. Replays do not extend a window. Open sets a password
expiry of at most 20 minutes. Close sets NOLOGIN and expires password
authentication. Existing connections can survive both controls. A separate
check-drained rejects any remaining connections.

The owner must verify the Worker is disabled, has no public ingress or preview,
has no cron, and the exact cache-disabled Hyperdrive points at the restricted
role and isolated database before using any control SQL. No control SQL
authenticates Cloudflare state. The caller must hold explicit approval and
independent owner custody throughout cleanup. PostgreSQL must permit the owner
to alter this exact role and see all its sessions. Fail closed if it does not.

## Lifecycle and outstanding work

1. Separately approve one disabled bootstrap and finite retention. Existing
   bootstrap creates a password directly in CI and transfers it only to
   Hyperdrive. The new provision fragment initializes the audit and reviewed grants in the
   same owner transaction after creation of the marked NOLOGIN role. The
   existing hosted bootstrap has not been adapted to call it. The existing
   bootstrap is not a reusable provisioner. Remove the owner URI after verified
   provisioning or cleanup. Never send a password through a connector.
2. Pin the new Hyperdrive ID and verify exact CI. Auth needs independently
   verified fresh metadata for each operation. Proposed evidence is a signed
   fixed-predicate attestation from the exact approved VMMS workflow and source
   SHA, bound to account, Worker, Hyperdrive ID, origin, role, cache policy,
   Auth SHA/run and observation time, expiring within five minutes. Auth must
   verify signer, source, audience, nonce and expiry. Transport, replay
   protection and verifier implementation remain unproven. Do not substitute
   unsigned metadata or broaden tokens.
3. For each separately approved proof, seed only the reserved synthetic fixture
   under the existing owner checks, then open the restricted role and activate
   the UI for at most 20 minutes. The fixed SQL builder supports seed and retire through the owner connector
   in a single transaction. Review connector support for multi-statement
   transactions and session identity before use.
   Preserve independent Auth grants and MFA. No automatic grant or extension.
4. Close UI and Auth gates, stop cron, reconcile invitations and revoke Auth
   membership. Close role login, remove bindings, and check zero connections.
   Drain the exact pool if necessary. Do not terminate unrelated sessions.
   Retire the exact fixture with audit using the reviewed owner path. A failed
   drain leaves the role closed and requires owner intervention.
5. At retention expiry, separately approve deletion of the exact Worker and
   Hyperdrive, then revoke only the reviewed grants and drop the role after
   zero-session verification. Retain audit and applied migrations. The guarded SQL decommissioner revokes the reviewed grants and drops the
   role after a drain check. It requires independently verified prior cloud
   removal and is not an automatic hosted cleanup mechanism.

No hosted activation is ready until the protected bootstrap integration,
connector transaction semantics, signed evidence transport and coordinated
rollback are reviewed and tested. Verify actual Cloudflare and Neon cost/headroom and connection
behavior before retention. Included Hyperdrive configuration capacity does
not guarantee zero database compute cost. If idle connections or cost cannot
be bounded, use the existing finite one-time bootstrap/retire procedure.

## Local evidence

Run `VMMS_PG_BIN=<postgres-bin> node --import tsx --test
scripts/staff-ui-reusable-control.test.ts scripts/staff-ui-reusable-postgres-proof.ts`.
The PostgreSQL test creates and removes its own loopback cluster. It exercises
owner control with a synthetic ledger and role, not the hosted Worker or full
staff fixture lifecycle. No live credentials are read.

The full disposable migration replay also exercises the provision fragment,
two seed/retire cycles, idempotent receipts, checksum denial and SQL
decommission. Run `node scripts/catchment-stage-postgres-proof.mjs --reusable
--workerd` with `VMMS_PG_BIN` set to the PostgreSQL binary directory.
The Workerd portion tests the existing catchment receiver, not a hosted staff UI.

## Narrow next approval

Review the SQL and existing bootstrap integration first. If approved, permit
only one disabled isolated baseline in the exact staging database, Worker and
cache-disabled Hyperdrive, with a fixed retention deadline and owner-controlled
decommission. Confirm provider cost and independent read-only metadata evidence
before provisioning. No standing owner URI, broad token, real identity or
production change. Each activation requires separate approval, a fresh
independently verified metadata contract and a maximum 20-minute UI window.
If read-only connector evidence cannot be independently authenticated and
bound to the exact operation, keep the gates closed. An existing trusted
read-only connector can supply evidence to a human reviewer, but its unsigned
output alone cannot satisfy automated Auth verification. No signer or Auth
repository changes are included.

## Disabled bootstrap integration

The separate manual workflow `vmms-reusable-stage-bootstrap.yml` is restricted
to `codex/reusable-employee-stage`, the named actor, an exact confirmed SHA and
a successful credential-free `verify` job for that SHA. It uses the
`vmms-reusable-stage` environment. That environment must be independently
configured with required reviewers and protected secrets before use. Its
existence in source does not establish hosted protection.

The database entrypoint creates the marked role NOLOGIN and initializes the
audit and restricted grants in one transaction. The protected bootstrap
passes the random password directly to the Hyperdrive API in memory. The
Worker configuration disables workers.dev, previews, cron and the UI gate.
If Hyperdrive rejects a NOLOGIN origin, bootstrap stops after one attempt.
There is no LOGIN fallback. The provider's acceptance of NOLOGIN has not been
verified. A partial failure may leave a closed role or Hyperdrive; inspect
exact metadata and use separately authorized guarded cleanup. Do not rerun
bootstrap over existing resources. Remove the owner URI from protected
custody after verified provisioning or cleanup. Existing finite mode is intact.

## Connector and evidence contract

`reusableConnectorCommand(action, operationId, minutes)` returns the exact
project, branch, database, role and individually valid `sql_statements` for
`run_sql_transaction`. It emits no BEGIN or COMMIT. Use a fresh UUID for
each operation and reuse it only for an identical replay. Open permits
1–20 minutes. Seed, retire, close and check-drained take zero minutes.
The last statement returns the durable receipt. Require exactly one matching
operation ID and action using `requireReusableReceipt`. Reject truncated,
missing or failed results. A receipt proves the recorded SQL operation only.
Do not interpret it as evidence of a Cloudflare gate or Auth approval.

For the first proposed pilot, retain Auth's existing direct Hyperdrive
metadata validation. A separately approved account-scoped Hyperdrive Read
only token could have a maximum 48-hour lifetime in protected Auth staging
custody, with early revocation and secret deletion after verified cleanup.
No token is created here. Confirm actual provider scope and expiry, and
retain it through Auth retirement. An independent read-only connector can
verify exact metadata for a human review, but its unsigned output cannot
replace Auth's authenticated check.

Review order is disabled bootstrap, verify exact resource metadata, pin Auth
and run exact CI, protected read-only preflight, independent audited Auth
pregrant, separately approved bounded activation, close UI/Auth, drain and
revoke, retire fixtures and verify zero connections. Final decommission
requires independently verified Cloudflare removal before the guarded SQL
role deletion. Provider-only checks include actual NOLOGIN Hyperdrive
creation, pool draining, token policy, environment review settings, capacity
and cost. None were exercised by local tests.

## Provider validation window and UI dispatch

Cloudflare validates origin login during Hyperdrive creation. The separately
approved bootstrap now opens only the restricted role for one minute, with
a 30-second request timeout and a finally-path close. It checks zero sessions
for up to ten seconds before permitting Worker upload. A failed drain stops
upload. No automatic session termination or pool restart is performed. A
provider-held pool can prevent completion. The owner must then review and
approve an exact-role drain or provider pool action. Password expiry limits
new password authentication if the runner dies, but does not close sessions
or guarantee NOLOGIN. Verify and close the role independently after an
interrupted run. A successful provider call followed by cleanup failure can
leave an orphaned Hyperdrive requiring guarded retirement.

The separate `vmms-reusable-stage-window.yml` dispatch supports enable and
disable on the reusable branch only. Enable requires exact verified SHA,
Hyperdrive ID, a 1–20 minute duration, Auth readiness and independent owner
verification of the open receipt. These inputs are reviewer assertions and
are not machine-verifiable proof of Auth or owner approval. The protected
environment must enforce independent review. The owner must verify the
receipt and its freshness against the exact database before enabling.
Disable can run on the confirmed SHA for emergency gate closure. After
disabling, close the role, verify drain, reconcile Auth and retire the fixture
using the owner connector. The window workflow never receives an owner URI.
Its configuration alone does not establish a protected environment.

Required owner approvals are disabled bootstrap including the temporary
one-minute login, then a separately bounded synthetic activation after Auth
preflight and audited grant. Confirm included capacity and pool behavior
before each. The proposed 48-hour Hyperdrive Read token needs separate
approval and early revocation after cleanup. No provider calls or hosted
operations were performed in local testing.

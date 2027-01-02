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
   Hyperdrive. Adapt that bootstrap to create the role NOLOGIN and initialize
   this audit in the same guarded provisioning transaction. The existing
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
   the UI for at most 20 minutes. The existing TypeScript fixture runner still
   requires an owner connection. A connector-compatible fixed SQL equivalent
   with identical checks and audit remains to be implemented and reviewed.
   Preserve independent Auth grants and MFA. No automatic grant or extension.
4. Close UI and Auth gates, stop cron, reconcile invitations and revoke Auth
   membership. Close role login, remove bindings, and check zero connections.
   Drain the exact pool if necessary. Do not terminate unrelated sessions.
   Retire the exact fixture with audit using the reviewed owner path. A failed
   drain leaves the role closed and requires owner intervention.
5. At retention expiry, separately approve deletion of the exact Worker and
   Hyperdrive, then revoke only the reviewed grants and drop the role after
   zero-session verification. Retain audit and applied migrations. The
   existing retirement scripts are not an automatic reusable decommissioner.

No hosted activation is ready until the missing provisioner, connector
fixture path, signed evidence transport and coordinated rollback are reviewed
and tested. Verify actual Cloudflare and Neon cost/headroom and connection
behavior before retention. Included Hyperdrive configuration capacity does
not guarantee zero database compute cost. If idle connections or cost cannot
be bounded, use the existing finite one-time bootstrap/retire procedure.

## Local evidence

Run `VMMS_PG_BIN=<postgres-bin> node --import tsx --test
scripts/staff-ui-reusable-control.test.ts scripts/staff-ui-reusable-postgres-proof.ts`.
The PostgreSQL test creates and removes its own loopback cluster. It exercises
owner control with a synthetic ledger and role, not the hosted Worker or full
staff fixture lifecycle. No live credentials are read.

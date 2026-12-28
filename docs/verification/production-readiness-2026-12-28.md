# Production readiness review

## Decision

The candidate is **not approved for production cutover**. Local and hosted
synthetic checks establish the tested contracts. They do not supply
qualified staff, vehicle-specific procedures, Finance decisions, physical
acceptance or operational sign-off. No production data or configuration was
changed in this review.

## Production observations

The existing Vercel projects are `raymond-gray-vmms` and
`raymond-gray-vmms-api`. On 28 December, `curl` against
`https://vmms.raymond-gray.org/` and `/api/v1/health` returned 200, with
JSON health, and `/api/v1/auth/oidc/start` returned 302 to shared Auth.
`vehicleservices.raymond-gray.org` serves a different application and its
API 404s do not establish VMMS health. Direct Vercel API health returned
200 JSON; direct API OIDC start returned 500. Sign-in must be checked through
the canonical browser origin. No authenticated production session was tested.

Production API identity configuration matched the reviewed origins and
callbacks, with MFA required and secrets present. The frontend's production
`VMMS_API_ORIGIN` still points to the older `api.raymond-gray.org` ingress.
The Vercel candidate now requires the stable
`https://raymond-gray-vmms-api.vercel.app` origin. Update that production
setting only during a coordinated, approved cutover, with the previous
setting retained for rollback. No environment or protection setting changed.

The read-only API-environment preflight is
`vercel env run --environment production --project raymond-gray-vmms-api -- node --import tsx scripts/vmms-vercel-production-readonly-preflight.mjs`.
It deliberately exits nonzero when privileges are not ready. The database
was the expected one, the runtime was a restricted non-owner without
memberships or schema creation, and the ledger matched the candidate prefix.
The runtime nevertheless had direct INSERT, UPDATE, DELETE and TRUNCATE
on the migration ledger. The production ledger contained 187 entries through
392. The candidate contains 192, leaving 393–397 pending. Migration 397
proposes removing runtime ledger writes. The Vercel startup guard requires
the exact ledger and restricted decision-table privileges. This is a
review proposal and has not been applied to production.

The disposable upgrade proof rehearses a direct runtime ledger grant and
its removal, checks the Vercel guard and rejects a corrupt ledger. It also
checks the previous Worker bridge. Production migration identity, actual
SQL ownership, backup, rollback and deployment compatibility still require
operator review. The old Cloudflare release workflow is not a Vercel release
workflow.

## Phase acceptance boundary

| Phase | Evidence and remaining acceptance |
| --- | --- |
| P01 | Source and design traceability checks exist. Management must confirm the final scope and exceptions. |
| P02 | Disposable PostgreSQL persistence and browser foundations are exercised. Hosted identity and recovery remain separate. |
| P03 | Synthetic role navigation and scoped deny tests cover site access. Real staff enrolment and role assignment require owner review. |
| P04 | Intake, callbacks and EV draft browser checks pass locally. Staff must validate real intake and concurrent visits. |
| P05 | Synthetic scanner and access tests pass. Production evidence is deliberately disabled pending approved storage, scanning, retention and restore. |
| P06 | Rate resolution and policy tests pass. Effective financial rates, taxes, payer terms and grant decisions require Finance approval. |
| P07 | Scoped intake and pricing contracts have synthetic coverage. Joint hosted integration and historical-data reconciliation remain open. |
| P08 | G2, G3, G4, separate post-release inspection and G5 progression have synthetic browser evidence. Vehicle-specific instructions, qualified staff and HV permits remain outstanding. |
| P09 | Restricted PostgreSQL billing, refund and handover race checks pass for supported cases. Multiple invoices, guarantees and live reconciliation require Finance decisions. |
| P10 | Synthetic workforce and staff-account tests cover access and offboarding. Real employment records, retention and reviewer assignments require HR approval. |
| P11 | Payroll configuration is outside the workshop pilot. Correction/reversal and statutory policy remain unapproved. |
| P12 | Synthetic scoped EV reports and signature checks pass. External insurer trust, revocation acceptance and independent billing remain open. |
| P13 | Automated role navigation and release checks are available. Physical camera/GPS, real staff UAT, hosted Auth/evidence, measured restore, pilot sign-off and post-launch review remain open. |

No phase is closed by this report. Earlier dated reports are historical
checkpoints and may describe limitations later addressed by synthetic tests.

## Release order

1. Obtain review of exact source, migration SQL 393–397, runtime privilege
   changes, verified backup/restore and rollback plan. Recheck the production
   ledger before any approved change.
2. Obtain site-specific controlled procedures, qualified named staff,
   independent inspection and HV permit coverage. Keep incomplete scopes
   blocked. Nominations do not certify competence.
3. Obtain Finance approval for effective policies and actual payment
   verification, with independent approval and correction controls.
4. Review production evidence ingress, storage, scanner, retention and
   recovery before enabling uploads. Verify hosted Auth and device UAT.
5. Only after applicable gates pass, release the exact reviewed source to the
   existing Vercel API and frontend projects, from the monorepo root with
   their configured root directories. Verify stable origins, health, OIDC,
   authenticated roles and negative paths. Record pilot acceptance and the
   post-launch review separately.

## Verification checkpoint

This review builds on `69e443b057c34b80404f11a0d9bdfc3a88591153`.
The following checks passed on the local candidate

- `bun run lint`, `bun run typecheck`, `bun run build`,
  `bun run docs:check` and `bun run docs:test`. The web build still warns
  about a large chunk.
- `node --import tsx scripts/vmms-local-journey-runner.mjs --upgrade-proof`
  verified the released bridge, restricted role migration through 397,
  Vercel schema guard and corrupted-ledger denial on disposable PostgreSQL.
- `node --import tsx scripts/vmms-local-journey-runner.mjs --tests`
  passed 286 API tests with one skipped and 65 web tests. The optional
  external evidence integration is the skipped test.
- `node --import tsx scripts/vmms-local-journey-runner.mjs --g2 --inspection --scan`
  passed the scoped related-job link, approval and denial journey,
  independent inspection and real local ClamAV download proof.
- The read-only production preflight above exited 1 as designed because
  the runtime still has ledger write privileges. Its ledger prefix matched.
  No migration was run against production.

The first integration run exposed direct-SQL test fixtures without a
migration ledger. Migration 397 now checks for the ledger before changing
its privileges. The production migration runner independently requires the
ledger to exist. The subsequent disposable suites passed.

## Follow-up

The released Vercel API compatibility rehearsal now checks synthetic
sign-in, retained sessions, scoped queue access and cross-site denial at
each migration boundary. The new candidate rejects intermediate schemas.
See the approval progression review for the scoped Today approval queue.
The local navigation audit passed for 30 synthetic accounts and 217 pages.
Approval discovery refreshes on window focus or on request, avoiding a
continuous stream of sensitive-read audit records.

### Vercel packaging rehearsal

`vercel build --prod` completed locally for both existing projects using
clean `git archive` source, inspected project settings and an empty production
environment file. No deployment or production environment values were used.
The local CLI ran Node 26; hosted projects specify Node 24, so hosted packaging
remains a separate check. The API build passed. The initial web build failed
when the function builder invoked npm against a Bun installation. The web
install command now uses npm, and the clean build produced the proxy function.
An HTTP test invoked the packaged function with a synthetic upstream and
verified stable-origin forwarding, bypass suppression and preview denial.
The function has a separate TypeScript configuration and is included in
`bun run typecheck`; the clean Vercel build produced no TypeScript diagnostics.

### Migration execution boundary

The production runner now rejects the application runtime principals and
requires the exact reviewed ledger prefix through migration 392 or later.
It cannot bootstrap an older production database. The read-only preflight
uses the same baseline check. This permits resuming only at a verified prefix
of the reviewed manifest. SQL checksums and the separate migration connection
checks still apply. No production migration was executed.

### Public ingress smoke gate

The candidate includes `node scripts/vmms-vercel-public-smoke.mjs` for
read-only health checks of the canonical web ingress and stable Vercel API.
Both passed on the current production endpoints on 28 December. Run
`node --test scripts/vmms-vercel-public-smoke.test.mjs` for the offline
negative-path checks. CI runs only the offline checks.

The optional `--sign-in` check requests fresh OIDC start transactions, so
run it only as part of an authorised release verification. It checks the
redirect, callback, PKCE and MFA parameters without following the redirect
or logging its contents. It does not prove a completed staff login.

The previously observed direct Vercel API OIDC start returned HTTP 500
while the canonical web ingress returned 302. The candidate web proxy
requires the stable Vercel API origin. This is a cutover blocker until the
exact deployed API and canonical proxy both pass sign-in verification.
The underlying direct-start failure has not been established. No production
configuration was changed to resolve it.

### Staff sign-in database preflight

The read-only production preflight now checks the runtime's EXECUTE
privileges for staff OIDC transaction and session functions, plus the attempt
counter's required table privileges and absence of row security. The current
production catalog passed these checks with no unavailable functions.
This does not execute a login or prove the identity-provider exchange.
The preflight still exited 1 because the runtime can write the migration
ledger. The direct Vercel sign-in failure remains unexplained by these
catalog checks. No login or production data was changed by this inspection.

`vercel env run --environment production --project raymond-gray-vmms-api -- node --import tsx scripts/vmms-vercel-production-readonly-preflight.mjs`
ran in a read-only transaction. The ledger matched the reviewed baseline
through 392, with migrations 393–397 pending.

The candidate now classifies staff sign-in infrastructure failures by
attempt limit, transaction expiry, transaction creation or provider discovery.
Only the stage, request ID and a bounded SQLSTATE are logged. Browser
navigation returns to a safe sign-in message, and API clients receive a
503. Deliberate rate-limit and access denials remain unchanged. Synthetic
provider-failure tests cover both responses. This improves diagnosis and
recovery after an approved deployment. It does not establish the cause of the
current production failure.

### Production change review packet

Code candidate `d640cc41e7efc12b41b37d3e74bdb449c8210a7e` is in draft
PR 4 against `68848ca5ac80f492ad29b7bbf9eb04eb7de5f95a`.
The full diff is the review unit. The following SQL files are the exact
pending production migration sequence. Verify the ledger and checksums again
immediately before an authorised execution.

| Migration | Effect | SHA-256 |
| --- | --- | --- |
| 393 | Adds independent technical scope review records, constraints, row security and a scoped grant lock. Adds a unique constraint to existing payer responses. | `a48fd94a160e49badfb211256ebc504296213f74a1185d2d0ba43cc7e90936f8` |
| 394 | Adds nullable G2 requirements, price/dispatch decisions and serialised grant/qualification checks. Existing policies do not acquire HV approval. | `aed8c67af52fe1c122b63b43d229f6482d29bb1e05ff4fdfbc57e38b6bf9c9cf` |
| 395 | Adds nullable collection-zone and inspection references, post-release inspection records and restricted Worker grants. | `809e0576348e0330caf748b977684f71cf0fea8c44c0b187261ddfe516a260f4` |
| 396 | Adds site-scoped, append-only HV responsibility nominations. No staff nominations, qualifications or permits are seeded. | `b7491b7e25aebc1c23290734f18fefc4f27c8ced7b723af4d1dce0b8f6ecf6ea` |
| 397 | Removes runtime writes to the migration ledger. The migration principal must own the ledger or have the necessary grant authority. | `8a4609305c81bd215179e4c8fe1c4716662a6b3a177478ba00dba12a04f46ba1` |

The migrations are individually transactional. The runner applies a five
second lock timeout and a sixty second statement timeout in production.
Existing-table constraint creation and permission changes require operator
review of locking, ownership and capacity. Successful earlier migrations
remain committed if a later one fails. Recheck the ledger before resuming.

Before approval, the operator needs to verify the direct migration principal,
current backup and measured restore, migration ownership and rollback target.
The synthetic bridge rehearsal checks compatibility at each ledger boundary.
A production rollback must use the reviewed compatible application/bridge and
preserve new records. Do not drop decision tables or reverse recorded
approvals as an application rollback. A database restore needs a separately
approved recovery point and reconciliation of subsequent writes.

The proposed cutover order is backup and privilege checks, reviewed
migrations, API deployment and direct health/sign-in verification, frontend
origin configuration and deployment, then canonical authenticated role and
negative-path checks. Retain the previous deployment aliases and frontend
origin setting for rollback. The candidate's API origin requires the stable
Vercel hostname. Do not promote it while its sign-in path fails. Record the
actual migration ledger and deployment IDs at each step.

Operational acceptance remains separate. The approved HV framework allows
staff nominations and establishes review inputs, but does not approve named
competence, permit lifecycle rules or vehicle instructions. Finance policy,
evidence storage/scanning/restore, hosted identity, staff/device UAT and
pilot sign-off remain outstanding. The candidate keeps HV dispatch blocked.
No production migration, configuration change or deployment was performed
in this review.

### Read-only operator prerequisite check

The production Neon branch was reported ready. Project settings report a
six-hour history retention window, and the snapshot listing returned no
snapshots for the production branch. Retention is not a measured restore
proof. No snapshot or restore branch was created.

A presence-only check of the API project's production environment found
neither `MIGRATION_DATABASE_URL` nor `VMMS_MIGRATION_BRANCH_ID`. This is
consistent with keeping the migration identity separate from the runtime.
It does not establish whether an operator-controlled migration connection
exists elsewhere. The operator must verify that connection, ownership,
backup and restore before the approved cutover. No credentials were printed.

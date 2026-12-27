# VMMS phased delivery handoff

## Start here

**P03 remains in progress — shared Auth, staff lifecycle, roles and RLS. Do not advance to P04.**

| Current checkpoint | Value |
| --- | --- |
| Last session | 2026-12-27 UTC. Management placement, site access and recent MFA controls implemented and locally verified. |
| Review branch | `codex/vmms-p03-isolated` in `/tmp/raymond-gray-vmms-p03`, implementation commit `88a5a32`, based on P02 `27d8b88`. The documentation commit follows it on the same branch. No push or deployment. |
| Main checkout | `/Users/pekay/Projects/raymond-gray-vmms` contains unrelated work. Preserve it; use the review branch for the implementation. Its handoff points here. |
| Last completed phase | P02. P03 acceptance is incomplete; production remains unchanged. |
| First action | Open `docs/architecture/shared-identity.md`, `apps/api/src/staff-account-worker.ts`, `apps/api/src/oidc-login.ts` and the P03 tasks. Implement P03-IDENTITY-CLAIM with a reviewed provider-bound claim, collision and replay handling, bootstrap, suspension, unlink and recovery. Resolve the shared Auth adapter and delivery contract with the identity owner before enabling it. Then complete P03-ROLE-COVERAGE and P03-DEC-ACCESS with persona and grant tests. Repeat P03 exit checks before advancing. |
| Release gate | Migrations 377 and 378 are unreleased. Production still requires a reviewed compatible release, backup and reconciliation plan and explicit approval. No production action was taken. |

### Reusable prompt for each new session

> Work in the Raymond Gray VMMS monorepo. Read AGENTS.md and docs/delivery/VMMS-HANDOFF.md. Resume the phase and first unfinished item in Start here. Check the actual files and evidence before repeating work. Implement, test and fix that phase only. Preserve unrelated work. Ask Samuel about conflicting choices. Before stopping, update this same handoff in place with results, incomplete items, blockers and the exact next action. Advance only when the phase passes its exit checks. Then stop for the next session.

### How to continue

1. Read [the docs index](../README.md), [system design](../architecture/system-design.md), [implementation plan](implementation-plan.md), [run plan](run-plan.md) and affected entries in [requirements](../requirements/requirements.json) and [tasks](tasks.json). Follow their dependency and status rules. Use CodeGraph for targeted navigation. Use the local Graphify map when broader relationships matter.
2. The owner identified `/Users/pekay/Downloads/Pekay/` as the primary source collection. Check the five December briefs covering operating remuneration and billing, 7 December add-on, 16 December addendum, operational finance and EV assessment. Record exact file/section references in the [acceptance matrix](../verification/vehicle-operations-acceptance-matrix.md). Reconcile duplicates, later revisions and owner decisions. If a source is unavailable, identify the missing file and affected tests.
3. One session owns one phase. A phase can span sessions. One writer maintains this file. Keep one writer per migration sequence, shared tracker and lockfile. Review delegated diffs and test results. Use small, reviewable changes. Keep secrets, personal records and raw authentication output out of evidence.
4. Check an item only after verifying its outcome. Record existing work that passes without rewriting it. Keep failed, skipped and untested cases open. Use the existing trackers for detailed requirements and tasks, including newly discovered gaps. Record decisions in [decisions.tsv](decisions.tsv) and unresolved choices in the [review register](../decisions/review-register.md).
5. Finish independent work within the phase while blocked. If a required check fails, keep the same phase and point to its first unresolved item. If only real activation awaits an owner decision, a phase may pass its software checks using synthetic evidence where specified. Carry that activation forward explicitly with owner and affected phases. Never mark the corresponding live requirement verified early.
6. Update **Start here**, the checklist and the session log below before every handoff, including interrupted work. Leave a retrievable commit or identify exact local paths and uncommitted changes. If the next agent lacks that worktree, transfer the reviewed changes and this file before switching machines. Never create a second handoff file.

### Evidence inherited from earlier sessions

- Shared Auth MFA and the linked active system administrator reached the production Requests and callbacks screen once. That check predates later web changes. Verify current session, navigation, grants and site access independently.
- The production ledger previously had **171 entries through migration 376**. Migration numbers have gaps. An earlier Worker rejected the database on a count mismatch. Check the actual migration names and runtime privileges again.
- Last reported web version `a957f3a3-8065-455b-aefc-c07b568fad82` and API version `763309df-4882-4902-ab8d-9f57a07bd527` are investigation leads. Verify the current routed versions. The later sidebar and VIN changes were made in the recovery worktree. Desktop collapse and real suffix results remain unverified. The intake and portal-wide redesign was proposed only.
- The existing matrix records substantial local implementation. Several older test reports disagree about billing and payroll runtime permissions. Reproduce the relevant tests on the reconciled version. Keep local, hosted staging, production and staff acceptance results separate.

## Phase checklist

### P01 — Establish the release baseline and resolve immediate risks

- [x] P01.1 Compare worktrees, deployed versions, bindings and workflows. Source-map attribution, owner smoke, local logout and baseline rollback checks are recorded in the latest session log. Preserve the untracked container configuration separately.
- [x] P01.2 Inventory known migrator consumers, obtain owner authorization, rotate the exposed production migrator credential, update the authorized GitHub secret and verify connectivity.
- [x] P01.3 Reconcile and verify the candidate, private binding, edge verification, Auth binding and preview exposure. Review the production delta and rollback limits. Deployment remains unapproved and requires a separate reviewed release.
- [x] P01.4 Map outstanding source requirements and tracker items to phase, owner and acceptance checks. The generated phase index and acceptance matrix validate against the trackers.

**Exit** — Record candidate SHA, worktree differences, credential remediation status, lockfile build results and live checks for web health, guarded direct API, MFA sign-in, authenticated site access and sign-out. Document rollback compatibility. Escalate any active exposure or outage immediately.

### P02 — Database, migration and testing foundations

- [x] Compare the reviewed migration manifest with the database ledger. Reject unknown, missing, duplicate or substituted names and modified SQL files. Preserve deployed migration files. The database stores names only, so file hashes do not establish historical production SQL execution.
- [x] Rehearse fresh install, 376→377 upgrade and logical restore on disposable PostgreSQL. Verify indexes, triggers, forced RLS, restricted runtime ownership and actual billing/payroll authority locks. Keep evidence-only dependencies separate.

**Exit verified** — Fresh and upgraded fixtures passed, restricted roles and cross-site denials were exercised, and unavailable database, ACL drift and ledger drift failed closed. The canonical-name pre-upgrade restore passed with the restricted runtime. A post-upgrade write disappeared on pre-upgrade restore, demonstrating the need for reconciliation after writes. No production rollback was attempted.

### P03 — Shared Auth, staff lifecycle, roles and RLS

Verified locally: P03-MANAGEMENT-PLACEMENT, P03-SITE-ACCESS and P03-RECENT-MFA. The three exit items below remain open until all their acceptance checks pass.

- [ ] Complete audited operator onboarding beyond the request queue. Verify subject lookup, recent MFA, issuer/subject linking, collisions, replacement, suspension, unlink, recovery and session revocation. Cover first administrator setup. Never link by email alone.
- [ ] Map screens, commands and grants for system administrator, managing director, general manager, Head of Service Centre, VMMS Operator, supervisor, team lead, inspector, service advisor, dispatcher, technician, EV/HV specialist, HR, payroll preparer and approver, billing, finance approver, auditor, vehicle owner, partner administrator and technician, insurer and integration service.
- [ ] Support combined lean staffing and separate future assignments. Resolve Head versus administrator role-placement authority with Samuel. Preserve individual accountability, independent approvals and separate machine credentials.

**Exit** — Test allowed and denied actions through UI, API and restricted PostgreSQL for wrong site, wrong organisation, expired grants, stale sessions and self-approval. Document onboarding and offboarding.

### P04 — Shared portal layout, reception and vehicle lookup

- [ ] Inventory every route by persona, including owner, external, print and restricted views. Apply shared controls, page purpose, clear labels, primary actions, review summaries and loading, empty, blocked, offline, conflict and retry states. Preserve approved branding. Check the logo and chevron in both sidebar states.
- [ ] Restructure intake on one page. Separate payer, reported owner, contact, vehicle, visit concern and specialist/warranty details. Distinguish required, optional, unknown and inapplicable values. Reveal conditional fields as needed. Preserve drafts, linked requests, error focus and safety messaging.
- [ ] Verify full VIN and last-five search in service history and relevant vehicle/work-order lookups. Show a clear full-VIN prompt for collisions. Require the complete VIN for registration. Test leading zeros, invalid input, no result, multiple matches and site isolation.

**Exit** — Browser-test new and returning vehicles, request conversion, draft recovery and keyboard navigation. Capture mobile, tablet, desktop, 200% and 400% zoom and accessibility results. Track remaining page-specific fixes under their phase.

### P05 — Evidence and technical readiness

- [ ] Verify isolated storage and malware scanning with real test services. Cover scan failure, timeout, quarantine, retry, accepted evidence linkage, access auditing, retention and restore. Keep production acceptance disabled until approved.
- [ ] Provide clear blocked states and identify every dependent action. Configure reviewed procedure versions, equipment, staff competency, training and HV restrictions. Keep unapproved procedures in draft.

**Exit** — Prove disabled-mode denials and isolated positive and negative evidence journeys. List operational restrictions and outstanding approvals for G1–G5 and EV.

### P06 — Ghana policy and service pricing

- [ ] Reconcile the [Ghana proposal](../decisions/ghana-policy-proposal-2026-12-24.md), [activation conditions](../decisions/ghana-production-readiness.md), December pricing examples and owner decisions. Ask Samuel about unresolved differences including tariffs and remuneration caps.
- [ ] Make values manually configurable with effective dates, currency, precision, version history, independent approval, conflict checks and snapshots. Include labour, callout packages, attendance, included time, equipment, diagnostics, parts, payer terms, tax, levies, refund windows, cancellations, credit notes, thresholds and payroll rules.

**Exit** — Reproduce approved examples and boundary cases with synthetic policies. Verify missing, conflicting and expired policy denials and unchanged historical calculations. Keep unconfirmed Ghana statutory values in draft.

### P07 — Direct Vehicle Services intake and historical records

- [ ] VMMS owns requests, retries, references, operational records, private tracking and approved pricing. Vehicle Services connects directly. RG Platform redirects users and preserves authorized legacy access. Reconcile older platform transfer code and failed-transfer visibility without creating a second booking path.
- [ ] Verify signed requests, structured journey fields, site mapping, stable clientRequestId, concurrent replay, changed-payload rejection, outage recovery, safe public status and unavailable pricing. Document exact endpoints and grants.
- [ ] Validate [greenfield CSV setup](../import/greenfield/v1/README.md), historical archive import, duplicate detection, quarantine, independent reconciliation and retention. Preserve unverified historical facts.

**Exit** — Joint synthetic browser and HTTP tests produce one operational record and stable private tracking through retries. Validate import counts and rejected rows. Record any hosted activation dependency.

### P08 — Workshop operations, partners and G1–G4

- [ ] Complete requests, callbacks, scheduling, recovery, intake, custody, triage, consent, diagnosis, estimates, payer variations, repair approval, assignment, task execution, parts, labour, inspection, release and service history. Verify each gate against its documented definition. Include repeat concerns, independent diagnoses and reopened jobs.
- [ ] Verify partner agreements, travel, competence, capacity, overlapping reservations, insurance, scoped access, claim review and settlement. Review work-order layouts, documents, learning, messages and supervisor queues.

**Exit** — Demonstrate each applicable service type from request to current release, including stale versions, concurrent assignments, denied variations, open holds and independent inspection. No diagnostic approval may authorize repair.

### P09 — Billing, refunds, management finance and G5

- [ ] Complete job costing, quotation and invoice approval, verified payments, allocations, receipts, credit notes, refunds, reversals and corrections. Reconcile actual versus billable time, approved extras and training exclusions. Verify immutable PDFs and delivery retry visibility.
- [ ] Verify balanced source-linked journals, budgets, shared costs, unit and consolidated reports, CSV exports and net credits. Reconcile invoice, cash and ledger totals.
- [ ] Verify G5 against the current order and technical release, holds, payer terms, unresolved allocations and pending refunds. Serialize competing corrections and handovers. Record one immutable handover with audit, receipt and outbox.

**Exit** — PostgreSQL tests prove balanced postings, independent approval, original-route verification, replay, period locks, refund races and stale-release denial. Exercise finance and handover screens. Keep real transfers and delivery gated.

### P10 — Private HR and workforce

- [ ] Verify employee and manager screens, employment and payroll start dates, profiles, attendance, corrections, entitlements, leave, restricted document references, audit history, retention and offboarding.

**Exit** — Demonstrate employee self-service, scoped manager review, independent decisions and denial of unrelated employee, site and document access. Confirm terminated access is revoked.

### P11 — Remuneration and payroll

- [ ] Verify mobile, workshop, management and temporary schemes, approved rosters, training exclusions, source contributions, top-ups, ceilings, maximum totals, statutory deductions and employer contributions.
- [ ] Close the documented base-only posting gap. Reconcile top-ups, corrected statements and reversals. Verify portal access to preparation, independent approval, lock, payable posting, payslips and reports.

**Exit** — Reconcile workbook examples and postings on disposable PostgreSQL. Prove concurrent replay posts once, protected periods stay locked and unauthorized changes fail. Keep production posting disabled pending verified statutory inputs, approvers and reconciliation.

### P12 — EV and insurer journeys

- [ ] Verify standalone assessment request, work order, case creation, governed templates, structured draft, linked evidence, independent issue, branded immutable signed PDF and signature verification. Bill assessment separately without authorizing repair.
- [ ] Complete insurer decisions, controlled sharing, revocation, supersession notices and acknowledgements. Verify a separate signed post-repair report requires the same vehicle and a current repair release.

**Exit** — Exercise the entire workflow through authorized screens and downloads. Test wrong vehicle, missing keys, invalid evidence, obsolete revisions, self-approval and unauthorized insurer access. Record real signing and template activation separately.

### P13 — Full acceptance, release and operations

- [ ] Close outstanding route and requirement gaps. Run clean installs, builds, typechecks, unit/API, real PostgreSQL, RLS, concurrency, storage, scanning, accessibility, responsive browser, offline and direct booking suites on one candidate. Perform staff and external-role UAT. Record failures and skips individually.
- [ ] Update requirements, tasks, matrix, delivery decisions and runbooks for onboarding, configuration, incident response, backup, restore and rollback. Confirm all five briefs and additional Pekay sources have a disposition and evidence.
- [ ] Review the exact diff and secrets scan. Commit and push authorized work, verify GitHub Actions, deploy the approved Cloudflare candidate and smoke-test the routed versions, MFA, authenticated reads and applicable workflows. Preserve supported rollback versions. Record test link, commit, CI run and deployed IDs.

**Exit** — Every applicable acceptance criterion has evidence. Any deferred scope has explicit owner disposition and impact. Report remaining live restrictions. Keep full production readiness open while required workflows, approvals or release checks remain unresolved.

## Session log

### 2026-12-26 UTC — P01, Codex, hosted verification

- Pushed review branch `codex/vmms-p01-release-candidate` through `f63e743cc58cbcb5f31181dba23b36544e387867`. Added root verification dependencies in `9d3314c` and a non-deploying P01 workflow in `8db2e6e`, corrected its Bun invocation in `f63e743`. Changes reside in the candidate worktree. Main checkout and recovery worktree changes remain intact.
- Live web `34165fec-3570-43b2-9057-a0a20ebcf7f2` and API `763309df-4882-4902-ab8d-9f57a07bd527` remain at 100%. Routed health returned 200 ready, direct API returned 403. Live API has MFA assurance required. Browser SSO reached the authorized Requests and callbacks site and sign-out returned to the login screen. No fresh MFA challenge was observed.
- Hosted [P01 proof](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52019003865) passed both Worker packaging and disposable PostgreSQL/Workerd jobs. Earlier full CI runs [52018098509](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52018098509) and [52018486068](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52018486068) failed in broader verification. The first lacked root dependencies. The second also exposed missing historical CSV fixtures in the checkout, browser dependencies and asset build issues. Full CI remains unresolved. The previously disabled CI workflow was restored to disabled after each run.
- No production deployment, migrations or data changes. Live feature provenance and rollback compatibility remain unproven. Review the prior recovery artifact evidence and compare the live version with the candidate before any promotion. Do not deploy the full API candidate to resolve a healthy web route.
- Resume P01.3 by obtaining an authorized fresh MFA sign-in and recording assurance without credentials. Review live version provenance and rollback against the current schema and bindings. Resolve full CI failures or document an owner-approved disposition. Update P01-RELEASE-RECONCILE and this handoff only after exit evidence is complete. P02 remains gated.

### 2026-12-26 UTC — P01, Codex

- Started and ended at `404dd9b` on `codex/vmms-cloudflare-rollout`. Preserved the separate dirty `b0ff8b5` recovery worktree and existing untracked container configuration.
- Live metadata showed web version `a957f3a3-8065-455b-aefc-c07b568fad82` and API version `763309df-4882-4902-ab8d-9f57a07bd527` at 100%. Web bindings included the API service and edge secret but lacked the production stage variable. Both web and direct API health returned 403 `VERIFIED_INGRESS_REQUIRED`. Escalate routed health failure to the release owner. Direct API denial is expected. The extra `raymond-gray-vmms-web-production` Worker exists at version `aa147354-36e3-4b96-a774-9d8fa33d6048`. Dependencies and exposure remain unverified.
- Changed `apps/web/src/worker.ts` and its test to deny production requests when the private binding is absent. Updated `.github/workflows/ci.yml` to check routed ready status before deployment. Added Node types in `apps/web/package.json`, `apps/web/tsconfig.json` and `bun.lock` to fix the web typecheck. No commits.
- `bun run typecheck` and `bun run build` passed. `cd apps/web && bun run test` passed 54, failed 0, skipped 0. `bun run test` stopped in API tests with 114 passed, 3 failed, 5 skipped. Evidence, foundation and migration-upgrade tests require missing test environment settings. No PostgreSQL proof established. `codegraph sync`, `codegraph affected apps/web/src/worker.ts` and `git diff --check` completed. Local Graphify ingress query used the recovery graph.
- No deployment, migrations, credential rotation or data changes. P01 remains open. Migrator rotation, authenticated smoke tests, live feature comparison and rollback compatibility remain unverified.
- Next agent should compare the live web binding metadata with the production config, review the candidate diff and prepare an authorized web-only recovery. The current CI preflight requires healthy routed service, so a recovery needs a reviewed way to validate the candidate before promotion. Verify routed health and MFA, site access and sign-out after any authorized rollout. Then continue P01.2 with the credential owner and finish P01.3–4 before advancing.

### 2026-12-26 UTC — P01, Codex, release candidate and live remediation

- Compared main `404dd9b` and recovery `b0ff8b5`, preserved existing changes and the unrelated untracked `apps/api/wrangler.container.production.jsonc`. Created local code candidate `d5ab7a9accf7f9958fd0efb7d9045b4eb992961f` on `codex/vmms-p01-release-candidate` using a separate index. No push or deployment. Candidate source files are listed below.
- Cloudflare reported web `34165fec-3570-43b2-9057-a0a20ebcf7f2` and API `763309df-4882-4902-ab8d-9f57a07bd527` at 100%. Web binds `VMMS_API` privately, API binds `AUTH_PRODUCTION` to shared Auth, and the runtime uses `vmms_cf_runtime`. Routed health returned 200 ready JSON, direct API returned 403 `VERIFIED_INGRESS_REQUIRED`, and unauthenticated session returned 200 with `authenticated:false`. Browser reached shared sign-in with the MFA request. No credentials were entered. Authenticated site read and sign-out remain unverified.
- Owner authorized the production `vmms_migrator` reset immediately after consumer inventory. No other consumers were known. Reset at 20:53:43 UTC, updated GitHub `MIGRATION_DATABASE_URL` at 20:53:49 UTC, and verified a connection as the migrator without printing credentials. Post-reset routed health passed. P01-MIGRATOR-REMEDIATION verified.
- Owner authorized disabling workers.dev and version URLs on both `raymond-gray-vmms-web-production` and `raymond-gray-vmms-web`. Cloudflare settings confirmed both disabled and all four alternate URLs returned 404. Canonical hostname and deployed versions preserved. The extra Worker had no custom domain or incoming service binding. No production data, migrations or code deployment changed.
- Local candidate passed frozen install, asset generation, typecheck, build, production config tests (2 passed), and Wrangler API/web dry runs. Disposable PostgreSQL 17 and Workerd proof passed with 171 migrations, 464 baseline grants, restricted runtime, ingress denial, drift and ACL fail-closed checks, synthetic MFA and site denial checks. Candidate API bundle SHA256 `06a2795fb53e92a97e41f24069804c6e7c7f8c24981d1e977ec0da77d1e5f2e4`, web bundle `58ddb9139084a85d12a83daaa5b943423fa3b2b1292d011316c96f0ac5a7ccd3`.
- Full local suite with disposable PostgreSQL 18 passed 229 API tests, 0 failed, 1 skipped for real S3/ClamAV, and 54 web tests passed. An initial run without the test database failed and was rerun with the disposable fixture. `bun run docs:test`, `bun run docs:check`, `python3 scripts/build-phase-acceptance-index.py --check`, `git diff --check`, CodeGraph sync and affected checks passed. Local Graphify used the existing code-only graph. Remote run 52004805102 passed for earlier commit `12c4336` synthetic proof only. The new candidate has no hosted CI result.
- P01-SOURCE-ROUTING verified. The phase index maps outstanding source requirements to checks and owners. Owner selected draft GHS 400 repair and 650 roadside with first hour included, and technician base 1,500, top-up ceiling 3,500, total cap 5,000. Authorized Finance/admin may propose configuration changes at any time with independent approval, effective dates and historical snapshots. No policy activated. Updated decision register and tracker acceptance for P06/P11.
- Remaining approvals and blockers — exact deployed source SHA and feature delta are unknown, rollback compatibility has no live proof, and authenticated smoke checks are pending. Review source provenance, live feature surface and rollback before requesting exact release approval. The owner must approve deployment and the protected CI release SHA before promotion. No rollback or deployment was attempted.
- Resume with P01.1 in `apps/web/wrangler.production.jsonc`, `apps/api/wrangler.production.jsonc` and the Cloudflare deployment metadata. Complete the authorized MFA/site-read/sign-out smoke test first. Compare the candidate against the actual deployed feature surface and verify rollback against the current schema and bindings. Run the candidate CI checks on the reviewed SHA and record approval and results. Close P01 only after every exit check passes.

### 2026-12-26 UTC — P04 intake increment, Codex

- Pushed [c3d850f](https://github.com/pekay23/raymond-gray-vmms/commit/c3d850f) to `codex/vmms-cloudflare-rollout` using an isolated worktree. The original dirty checkout and separate P01 candidate remain untouched. Integrate this commit into the reviewed release candidate without discarding other changes.
- Added visit-level SOC/SOH (0–100%, optional), site-scoped full/5/6-character VIN search with explicit match selection, audited descriptive vehicle corrections with stale-snapshot rejection, and a responsive signed-out page. New vehicles still require a full VIN. Removed unsafe vendor chunk splitting to prevent the previously reproduced blank-page initialization error.
- API and web typechecks, web tests (53 passed), build, focused disposable PostgreSQL 18 VIN/correction/SOH test (1 passed), and desktop/mobile signed-out rendering (no page errors) passed. The focused database test exercised site isolation and stale correction denial. Full suites and authenticated intake browser UAT were not run for this increment.
- Migration `377_vehicle_intake_battery_and_corrections.sql` adds the SOH column and narrowly scoped vehicle descriptive-column UPDATE privileges. It ran only on disposable PostgreSQL. No production migration, deployment or activation occurred in this session.
- P02 owns the migration rehearsal and compatibility checks; P04 owns intake and browser acceptance. The existing production candidate ledger expects exactly 171 migrations through 376. Applying 377 alone can fail the API preflight. Do not run the production migrator yet.
- Next owner action — finish P01 release reconciliation, integrate `c3d850f`, update `apps/api/src/cloudflare-production-ledger.ts` and the exact-ledger/count/latest checks in `cloudflare-production-candidate.ts` for the reviewed 377 generation. Rehearse 376→377 with `vmms_cf_runtime`, verify grants, RLS, correction auditing and compatible rollback, then run hosted candidate checks. Arrange an explicitly reviewed migration/API/web release sequence with the owner. Verify routed health, staff sign-in, intake, suffix collisions and logout after promotion. Keep P02/P04 open until their acceptance checks pass.

### 2026-12-26 UTC — P01 security milestone, Bill/Codex coordination

- The production-only `vmms_migrator` password rotation was completed with owner approval. The new migrator authentication and the separate `vmms_cf_runtime` connection were verified. The production migration ledger remains unchanged at 171 names through migration 376, and routed VMMS health remains HTTP 200.
- No secret values are recorded here. The previous migrator credential must not be reused. When migration 377 is separately approved, retrieve the current migration connection details securely from Neon, then verify the target branch and consumer before running the migration.
- No migration 377, source/config change, deployment, or production data change occurred in this milestone. Migration 377 remains blocked on the reviewed ledger update, disposable 376→377 rehearsal, privilege/RLS checks, rollback compatibility and coordinated API/web release.

Documentation changes remain in the main checkout, including `docs/delivery/VMMS-HANDOFF.md`, `docs/delivery/tasks.json`, `docs/delivery/implementation-tracker.md`, `docs/delivery/decisions.tsv`, `docs/decisions/ghana-policy-proposal-2026-12-24.md`, `docs/decisions/review-register.md`, `docs/verification/vehicle-operations-acceptance-matrix.md` and `docs/verification/phase-acceptance-index.json`. Requirements remain independently tracked.

Candidate code and configuration files

- `.gitattributes`
- `.github/workflows/ci.yml`
- `apps/api/src/cloudflare-ingress.ts`
- `apps/api/src/cloudflare-production-candidate.ts`
- `apps/api/src/cloudflare-production-config.ts`
- `apps/api/src/cloudflare-production-ledger.ts`
- `apps/api/src/config.ts`
- `apps/api/src/identity.ts`
- `apps/api/src/oidc-logout.ts`
- `apps/api/src/routes.ts`
- `apps/api/src/service-history.ts`
- `apps/api/test/cloudflare-ingress.test.ts`
- `apps/api/wrangler.production.jsonc`
- `apps/web/package.json`
- `apps/web/src/pages/service-history.tsx`
- `apps/web/src/styles.css`
- `apps/web/src/worker.test.ts`
- `apps/web/src/worker.ts`
- `apps/web/src/workspace.tsx`
- `apps/web/tsconfig.json`
- `apps/web/vite.cloudflare.config.ts`
- `apps/web/vite.config.ts`
- `apps/web/wrangler.production.jsonc`
- `bun.lock`
- `package.json`
- `patches/find-my-way@9.10.2.patch`
- `scripts/check-production-worker-config.mjs`
- `scripts/check-production-worker-config.test.mjs`
- `scripts/vmms-p01-workerd-proof.mjs`

Append one compact entry per session here. Keep earlier entries. The top checkpoint must always agree with the newest entry.

| Field | Fill in before stopping |
| --- | --- |
| Session | UTC date, phase, agent, branch, starting and ending commit or dirty paths |
| Outcome | Verified items, changed files, tracker IDs and evidence links |
| Checks | Exact commands, environment, pass/fail/skip counts and first actionable failure |
| Live impact | Deployments, migrations, flags, rollback reference or none |
| Remaining | Unfinished items, blockers, decision owner, affected workflows and safe work available |
| Resume | Phase and item, exact file or command to open first, expected result and next test |


### 2026-12-26 UTC — P01, Codex, full verification and owner smoke

- Review branch advanced from `f63e743` to `d5a5316`. Added fictional historical CSV templates and examples, root verification dependencies, isolated full-verification CI setup, corrected Bun script delegation, fixed local path normalization and responsive navigation contrast. Browser tests now wait for rendered controls and viewport changes. No production changes.
- [Hosted run 52023671994](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52023671994) passed all three jobs, including full verification on disposable services, PostgreSQL/Workerd proof and Worker packaging. Earlier runs failed on missing fixtures, script delegation, browser timing and contrast. The original CI workflow remains disabled as before. Full verification used synthetic database and browser services.
- Owner reported completing MFA and authorized site read. First logout confirmation gave no visible confirmation. Second click showed “The logout confirmation is invalid or expired.” Refresh showed the VMMS login screen. Central logout completion remains unverified. Live health returned 200 ready and direct API returned 403. Live web `34165fec-3570-43b2-9057-a0a20ebcf7f2` and API `763309df-4882-4902-ab8d-9f57a07bd527` remained at 100%.
- The error text belongs to the shared Auth OAuth provider. A synthetic local Better Auth 1.8 beta memory-adapter probe returned a confirmation cookie and a successful first confirmation redirect. This does not reproduce the production failure or prove central logout. Investigate the first response, cookie delivery and redirect with the identity owner using sanitized browser evidence. Never log cookie values or authorization URLs.
- Cloudflare metadata showed prior web `a14df84e-ff0f-4732-a0f3-ba15e30fa543` and API `4445c6d0-c3db-4e6e-bbfe-57f344052d07` with matching binding names. API MFA flag was true. Binding names alone do not prove schema or secret compatibility. No rollback attempted. A live source download attempt failed and exact source attribution remains open.
- Preserve remote `c3d850f` intake work and migration 377. The tested P01 candidate predates that change and uses the 171-migration proof. Reconcile the two branches in a separate worktree and rerun candidate checks before promotion. Do not apply 377 to production without its reviewed release sequence.
- P01.2 and P01.4 remain verified. P01.1 and P01.3 and `P01-RELEASE-RECONCILE` remain open. Next review central logout, establish compatible rollback with exact artifacts and current schema, then reconcile the candidate and record release disposition. Advance only after exit evidence is complete.

### 2026-12-26 UTC — P01 closed, Codex

- P01.1–P01.4 verified for baseline reconciliation. Owner completed production MFA and authorized Requests and callbacks read. The first shared logout confirmation gave no visible confirmation; a second click returned invalid or expired. Refresh showed the VMMS sign-in screen. This establishes local sign-out, with central session termination still unverified. A synthetic Better Auth probe confirmed first confirmation redirects and replay returns 400. P03 should investigate the first live confirmation with sanitized evidence if it recurs.
- Read-only Cloudflare Worker content retrieval established the live artifact hashes. API SHA-256 `5f34062f60acb214075632c199f6bd5ebe13c6da7779c8e82e87546d31d67834`, API source map `782879235f954abe43dd06eed02eaf79ad7b8c16e50cdc4093c27a8c654077cc`, web SHA-256 `58ddb9139084a85d12a83daaa5b943423fa3b2b1292d011316c96f0ac5a7ccd3`. Of 60 mapped API TypeScript files, 58 match commit `12c43364` byte for byte. The exceptions are `cloudflare-production-candidate.ts` (weaker count-only ledger and privilege checks live) and `work-order-access.ts` (the commit adds system-administrator read access). Web worker source matches. No exact Git commit is asserted for the live bundle.
- Ran `scripts/vmms-p01-live-baseline-proof.mjs` with authorized local live artifacts, Miniflare 5.20261217.1 and disposable PostgreSQL 17.12. Passed 171 migrations, 464 baseline grants, restricted runtime, four ingress denials, synthetic MFA and own-site request read, foreign-site denial, local session revocation and single-use logout callback. Live preflight accepted writable ledger privileges and a same-count substituted migration name. The candidate rejects both. The proof uses a synthetic identity provider and does not prove live central logout.
- Candidate `f2f52cd` reconciles `c3d850f` intake, VIN and sign-out layout changes with P01. It also contains wider workflow changes and migration 377. The candidate proof deliberately tests the 171-migration baseline through 376. Current live Worker versions are the rollback references for the unchanged 171 schema. No rollback to those versions is established after 377. Do not promote the whole candidate or run 377 until P02 proves compatibility and a scoped release is approved.
- [Hosted run 52025197173](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52025197173) passed full disposable verification, production Worker packaging and private API PostgreSQL/Workerd proof, 3 jobs passed, 0 failed. Local live proof passed after fixing its fixture for the deployed role policy. Production health 200 and direct API 403 rechecked. Production credentials rotation and preview restrictions were verified in earlier entries.
- Changed files this session: `scripts/vmms-p01-live-baseline-proof.mjs`, `docs/delivery/VMMS-HANDOFF.md`, `docs/delivery/tasks.json`, `docs/delivery/implementation-tracker.md`, `docs/verification/phase-acceptance-index.json`. Candidate commits `58ee092`, `68d25be`, `f2f52cd` are on the review branch. Main checkout remains uncommitted.
- No deployments, migrations, flags or production data changes. Release approval remains outstanding. Next agent starts P02 by reading migration 377 and the production ledger checks, then rehearses upgrade, restricted privileges, RLS and rollback on disposable PostgreSQL. Keep 377 unreleased until a compatible API/web sequence is reviewed.

### 2026-12-26 UTC — live central logout investigation

- Reproduced the first confirmation staying on the live Auth page. Navigating to the live Auth account page then showed “Sign in to manage your account”, confirming the central session ended. A second confirmation was not submitted.
- Chrome synthetic reproduction showed a successful confirmation POST followed by a cross-origin redirect blocked by `form-action 'self'`. The scoped policy allowed the redirect. The live response header was not independently captured, so the cause remains strongly supported rather than directly proven.
- Shared Auth fix is on local branch `codex/vmms-logout-csp-fix`, commit `937ba196ec7b4bd4b1f7e4b00ee60da4916ae862` in `/private/tmp/rg-auth-vmms-logout-csp`. A separate release snapshot at `/private/tmp/rg-auth-live-logout-candidate` preserves the 23 verified source files from live deployment `dpl_Dgwz3DkXjjtp48dMsjf4ZUhEW9A6` and changes only `api/index.mjs` plus new `logout-confirmation-csp.mjs`. File hashes are in `/private/tmp/rg-auth-live-logout-candidate-manifest.json`. The Auth branch contains tests and staging support; do not deploy its newer unrelated source wholesale.
- Tests passed 9/9 Auth unit tests and 3/3 scoped policy and Chrome regression tests. Chrome tests intercept all requests and block real Auth and VMMS DNS. The original policy blocked the redirect; the scoped policy allowed it.
- Pending owner approval for the existing `raymond-gray-auth` Vercel project. Proposed sequence is verify snapshot hashes, link a clean staging directory to that existing project, run a preview build, inspect the source diff and build, then deploy the same snapshot to Production after approval. Verify canonical Auth health and a fresh owner MFA → VMMS → sign-out → confirmation → VMMS signed-out redirect. Roll back to `dpl_Dgwz3DkXjjtp48dMsjf4ZUhEW9A6` if verification fails. No database, credential or DNS changes. No deployment performed. P02 remains with its separate owner.


### 2026-12-26 UTC — P02 completed, Codex

- Created `codex/vmms-p02-foundations` from P01 `f2f52cd` in `/tmp/raymond-gray-vmms-p02`. Implementation commit `a4f9d00b565c8d200da0a95a34aba5245d8d40ef`. Main checkout and recovery worktree remain preserved. This branch has not been pushed or deployed.
- Added exact migration planning and reviewed SQL checksums. The migrator verifies the file manifest and checksums before connecting, rejects divergent ledgers, serializes migrators, and restricts production to the reviewed baseline. Unreleased 377 grants only descriptive vehicle column updates to the separate Cloudflare runtime. The API gate now requires 172 exact migrations, the battery column, correction privileges and membership/billing/payroll function access.
- `scripts/vmms-p02-database-proof.mjs` passed on isolated PostgreSQL 17.12. Fresh install 172, upgrade 171→172, 464 baseline grants, 11 restricted-role checks, 4 forced-RLS tables, 4 index/trigger checks, 2 concurrent migrators, positive and denied scoped reads and authority locks. Real pg_dump/pg_restore recovered both 171 and 172 snapshots with ACLs and synthetic records. Restoring the canonical name recovered 171; the post-upgrade write was absent as expected.
- `bun run test` on disposable PostgreSQL 17 passed 231 API and 54 web tests, 0 failures, 1 API skip for real S3/ClamAV. `bun run typecheck`, `bun run build`, `bun run docs:test`, `bun run docs:check` and the phase-index check passed. Wrangler API/web dry runs passed. Workerd proof passed for 172 migrations, restricted role, unavailable database, missing grants, ACL and ledger drift, ingress, synthetic MFA and site isolation. API bundle SHA256 `66014ea134bbfa51016d0a758976577b00aa778235c716edf2e55f4766a3c0bc`.
- The first Workerd rerun failed because the offline fixture became the default worker. Reordered the fixtures and reran successfully. CodeGraph sync and affected checks passed on the main index; the P02 worktree has no separate index. A local code-only Graphify query was used for database relationships.
- Changed in the implementation commit: `.github/workflows/ci.yml`, `apps/api/migrations/377_vehicle_intake_battery_and_corrections.sql`, `apps/api/scripts/migrate.ts`, `apps/api/src/cloudflare-production-candidate.ts`, `apps/api/src/cloudflare-production-ledger.ts`, `apps/api/src/migration-checksums.ts`, `apps/api/src/migration-plan.ts`, `apps/api/test/migration-plan.test.ts`, `scripts/vmms-p01-workerd-proof.mjs`, `scripts/vmms-p02-database-proof.mjs`.
- Updated this handoff, `docs/delivery/tasks.json`, `docs/delivery/implementation-tracker.md`, `docs/delivery/decisions.tsv` and `docs/verification/phase-acceptance-index.json` in the main checkout. P02-MIGRATION-GUARD, P02-RUNTIME-BOUNDARIES and P02-RESTORE-REHEARSAL are verified. AT-20 remains open for live release and operational acceptance.
- No production data, flags, migrations or deployments changed. The new CI job and its Docker-based client path have not run on hosted CI. Production migration and deployment require separate approval, a reviewed exact SHA and a compatible rollback plan. The live 171-only API cannot serve against 172. A restore after writes requires reconciliation and owner approval.
- Resume P03 in `codex/vmms-p02-foundations` at the documentation commit following `a4f9d00`. The branch includes the current tracker and handoff. Read the P03 checklist and shared identity contracts, inspect current implementation, then run authorized and denied identity/site tests on disposable PostgreSQL. Stop after P03 and update this same handoff.


### 2026-12-27 UTC — P03 partial implementation, Codex

- Review branch `codex/vmms-p03-isolated`, implementation `88a5a32`. P03 remains open. Head and System Administrator may appoint each other and other existing roles for other people. Neither may elevate themselves to management or place Operator. Operator is the developer and has a separate controlled bootstrap; use synthetic role rehearsals for development. System Administrator may request accounts for Head appointments; a request does not place a role or grant authority.
- Added site access changes with revisions, audit, session invalidation and protected accounts; recent signed MFA is required for sensitive commands when production MFA assurance is enabled. Added site activity UI, role boundary documentation, and migration 378 with restricted grants. No technical, inspection or financial grants are implied by role placement.
- Full `bun run test` on disposable PostgreSQL 17: API 233 passed, 0 failed, 1 skipped (real S3/ClamAV); web 54 passed. An initial run failed two account requests because the new column lacked INSERT privilege; corrected migration grants and reran successfully. Typecheck, API build, web Cloudflare build, API/web Wrangler dry runs, docs:test, docs:check, phase index check and git diff --check passed.
- `scripts/vmms-p02-database-proof.mjs`: fresh 173, upgrade 171→173, 464 baseline grants, 11 restricted-role checks, forced RLS, two concurrent migrators and actual restore passed. Post-upgrade writes require reconciliation. `scripts/vmms-p01-workerd-proof.mjs`: 173 exact migrations, restricted runtime, ingress, synthetic MFA and site isolation passed; API bundle SHA256 `b68de97efc57cb44ec2de17a87e9dd2d394263f0f25cd02e2df5b09cc97af2c5`.
- `scripts/vmms-p03-browser-proof.mjs`: two synthetic browser profiles, site suspension and zero accessibility violations. CodeGraph local sync and affected-test selection passed; local Graphify queried without an external backend. No hosted or real shared Auth enrollment was verified.
- P03-IDENTITY-CLAIM remains open: the existing provisioning worker has no configured shared Auth adapter or verified subject claim; bootstrap, collision, replacement, unlink and recovery are not complete. The identity owner must confirm the provider enrollment/claim and recovery contract. P03-ROLE-COVERAGE and P03-DEC-ACCESS remain open: the persona matrix is an inventory, and complete distinct persona/partner/payer and financial denial evidence is still required. Do not mark requirements or P03 complete from these partial checks.
- No deployment, production migration, flags, credentials or production records changed. Migration and release approval remain outstanding. Next agent: follow Start here, implement and test the claim on disposable services, then close persona and grant checks. Update this same handoff and advance only after P03 exit evidence passes.
- Changed files in `88a5a32`:
- `apps/api/migrations/378_staff_site_access_lifecycle.sql`
- `apps/api/scripts/migrate.ts`
- `apps/api/src/cloudflare-production-candidate.ts`
- `apps/api/src/cloudflare-production-ledger.ts`
- `apps/api/src/identity.ts`
- `apps/api/src/migration-checksums.ts`
- `apps/api/src/oidc-client.ts`
- `apps/api/src/oidc-login.ts`
- `apps/api/src/routes.ts`
- `apps/api/src/sensitive-read-audit.ts`
- `apps/api/src/staff-account-admin.ts`
- `apps/api/src/staff-site-access.ts`
- `apps/api/src/workforce.ts`
- `apps/api/test/foundation.test.ts`
- `apps/api/test/oidc-client.test.ts`
- `apps/web/src/api.ts`
- `apps/web/src/pages/staff-accounts.tsx`
- `apps/web/src/pages/staff-site-access.tsx`
- `apps/web/src/pages/workforce.tsx`
- `apps/web/src/ui.tsx`
- `apps/web/src/workspace.tsx`
- `docs/architecture/operator-account-administration.md`
- `docs/architecture/staff-access-matrix.md`
- `docs/decisions/review-register.md`
- `docs/delivery/decisions.tsv`
- `docs/delivery/implementation-tracker.md`
- `docs/delivery/tasks.json`
- `docs/verification/phase-acceptance-index.json`
- `scripts/vmms-p01-workerd-proof.mjs`
- `scripts/vmms-p02-database-proof.mjs`
- `scripts/vmms-p03-browser-proof.mjs`
- `docs/delivery/VMMS-HANDOFF.md` (this checkpoint).

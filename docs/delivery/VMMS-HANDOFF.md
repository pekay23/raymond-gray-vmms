# VMMS phased delivery handoff

## Current review candidate — 28 December 2026

The isolated `codex/vmms-g2-gated-work` branch contains the approval progression, scoped evidence and role-navigation changes. [Draft PR #4](https://github.com/pekay23/raymond-gray-vmms/pull/4) targets main. The main branch remains at 68848ca. The candidate includes CI lint and an EV assessment request read/draft correction. See the [verification report](../verification/approval-progression-review-2026-12-28.md).

Local lint, typecheck, build, documentation validation, disposable PostgreSQL tests, 30-account/214-destination Chromium navigation, G2/inspection/ClamAV and the focused EV request browser journey passed. The browser checks do not establish every staff action or physical-device acceptance. The separate [hosted verification-only run](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52331899935) passed on 041be90. The general CI workflow is manually disabled. No production deployment or migration was performed.

Before release, obtain the operator's review of migrations and rollback compatibility, effective controlled procedures and independent qualified staff grants, Finance policy acceptance, HV permit coverage and hosted Auth/evidence acceptance. Complete staff/device UAT and verify the exact deployed SHA and authenticated journeys. Keep phases open until their acceptance evidence exists.

## Current checkpoint — local Mac verification, 27 December 2026

The synthetic follow-up added `scripts/vmms-local-journey-runner.mjs` and extended `apps/api/test/vehicle-billing-postgres.test.ts`. The restricted PostgreSQL test passed competing G5 handovers and a safety hold, plus concurrent refund replay with single audit history. Chrome intake, queue, evidence, learning and synthetic payroll proofs passed. Work-plan and Finance browser proofs remain open. The interactive runner opens a disposable local workspace with two synthetic jobs and private temporary staff credentials. See the [verification report](../verification/local-mac-2026-12-27/README.md) for commands and limits. No production records were changed. Keep P09 open for remaining race coverage and Finance acceptance.

**Resume in the isolated implementation checkout** `/tmp/raymond-gray-vmms-p05`, branch `codex/vmms-p06-p07`, HEAD `4480f9f8edd92f288d6e09cbb1dd5999c63ba0ff`. The main checkout has unrelated changes and was not the tested candidate. No commits or deployments were made in this session. This checkpoint supersedes the older Start here and session entries below.

[Local verification report](../verification/local-mac-2026-12-27/README.md) records phase evidence, commands, failures, blockers and source fingerprint. The final release suite passed all 16 checks and its evidence matched the candidate. Restricted PostgreSQL migration, restore, RLS and grant checks passed, including the P06 legacy duplicate denial and P07 signed intake. The intake browser response-loss regression passed after the fix. Extended work-plan, navigation and finance browser proofs remain open. No staff or physical-device UAT was performed.

**Changed files:** `apps/web/src/pages/intake.tsx`, `apps/web/src/drafts.ts`, `apps/web/src/drafts.test.ts`, `apps/api/test/vehicle-billing-postgres.test.ts`, `apps/api/test/vehicle-services-booking-persistence.integration.ts`, `scripts/vmms-p02-database-proof.mjs`, `scripts/service-requests-real-browser.mjs`, `scripts/work-plan-browser.mjs`, plus this handoff and the local verification report and evidence. All implementation changes remain uncommitted for review.

**Next action:** Review the P06 authoritative visit, approved time and consent sources with Finance and obtain the outstanding policy, tax and limit decisions. The focused G5 checks passed lock ordering and all current rejection paths; a real concurrent end-to-end race proof remains blocked until approved technical-release, invoice, payment, refund, grant and command-receipt fixture authorities are available. Resolve the failed browser proofs against the current navigation and blocker text. Arrange guided staff UAT and physical camera checks before release approval.

**Release:** No production database writes, migrations, deployments, DNS changes, paid resources or real notifications. Production status was not rechecked. Technical procedures, financial policy, insurer trust and staff sign-off require their respective owners. No phase or live requirement was closed.

## Start here

**Implementation first.** Resume P06 in the isolated checkout. See [implementation gaps](implementation-gaps.md). P05 acceptance remains open.

**P05–P13 remain open.** The owner requested starting P10–P13 while earlier acceptance checks remain open. P10–P13 have initial software evidence only.

| Current checkpoint | Value |
| --- | --- |
| Last session | P06 billing validation in 2d2f6b3 on the isolated branch. The rollout checkout has the older five-test pricing suite. |
| Review source | `codex/vmms-p06-p07` in `/tmp/raymond-gray-vmms-p05`. Implementation commits include `58a7ce2` and `0e44010`. |
| Main checkout | Preserve unrelated working changes in `/Users/pekay/Projects/raymond-gray-vmms`. The handoff is also updated there. |
| Unfinished | P05–P09 integration and policy checks remain open. P10 HR isolation and offboarding, P11 corrections and posting, P12 insurer and signed report journeys, and P13 full acceptance remain open. |
| First action | Run the restricted PostgreSQL billing and foundation suites on a disposable host. Test approval of a legacy proposal with duplicate evidence. Confirm the authorised visit, approved time and consent records with Finance before connecting tariff pricing. |
| Release gate | No production change. Migrations 380–381 and grants and rates require separate review. Production remains at the last verified 174-entry ledger. |

### Deferred staff and device acceptance

The owner will arrange guided staff testing once the remaining system workflows are ready. Schedule this during P13 before final acceptance. Keep these checks open until staff actually perform them. They do not block continued software work on P05 onward.

- [ ] Guided staff UAT — the owner and assistant walk each relevant staff and partner persona through its permitted workflows using approved test accounts and test records. Check intake, returning vehicles and VIN collisions, navigation, permissions and blocked actions. Record tester, date, device, outcome and issues without sensitive data.
- [ ] Physical camera checks — on representative staff phones and tablets, verify camera permission, capture, preview, upload, denial and retry in the intended intake workflow. Record device/browser and results. Use approved test images and keep production evidence controls intact.
- [ ] Review findings with the owner, fix defects, retest and record sign-off before closing the corresponding acceptance items. Keep automated results separate from staff sign-off.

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

- [x] Verify audited Operator onboarding, provider-bound subject lookup, recent MFA, collision and replay denial, explicit activation, suspension, unlink, recovery, session revocation and controlled first setup.
- [x] Map requested personas and independent grants. Verify partner isolation, financial self-approval denial, expired grants and scoped audit access.
- [x] Support combined internal roles and separate assignments. Head and System Administrator may appoint other people to management roles. Operator placement remains separately controlled.
- [x] Exercise allowed and denied actions through the synthetic browser, API and restricted PostgreSQL. Document onboarding and offboarding.

**Exit verified locally** — See [P03 evidence](../verification/p03-staff-access-2026-12-27.md), [staff access matrix](../architecture/staff-access-matrix.md) and [owner runbook](../architecture/staff-identity-owner-runbook.md). The three previously open P03 tasks are verified. USER-032 remains in progress for production approvals and activation.

### P04 — Shared portal layout, reception and vehicle lookup

- [x] Inventory workspace, owner, partner, restricted and print routes. Add shared page labels and purposes. Verify sidebar logo, collapse, expansion and keyboard access.
- [x] Restructure intake into one page with separate payer, reported owner, contact, vehicle, concern and specialist details. Preserve drafts and request context. Review changed request versions before retrying.
- [x] Verify full VIN and last-five lookup, collision prompts, leading zeros, invalid input, no results and site isolation. Registration requires the complete VIN.
- [x] Verify new and returning vehicles, request conversion, draft recovery, offline blocking, keyboard access, mobile, tablet, desktop and actual 200% and 400% Chromium zoom.

**Exit verified locally** — See [P04 evidence and route inventory](../verification/p04-portal-reception-2026-12-27.md). PostgreSQL API tests passed 236 with one existing real-service skip, web tests passed 56, and browser, axe, typecheck, build and traceability checks passed. The route sweep used unavailable API responses and does not establish every restricted business workflow. Staff UAT and physical camera verification remain open. Production routing smoke passed as recorded below.

### P05 — Evidence and technical readiness

- [ ] Verify isolated storage and malware scanning with real test services. Cover scan failure, timeout, quarantine, retry, accepted evidence linkage, access auditing, retention and restore. Keep production acceptance disabled until approved.
- [ ] Provide clear blocked states and identify every dependent action. Configure reviewed procedure versions, equipment, staff competency, training and HV restrictions. Keep unapproved procedures in draft.
- [x] Targeted disabled-mode and safety projection unit checks, gate guidance, typechecks and builds passed. See [P05 evidence](../verification/p05-evidence-technical-readiness-2026-12-27.md).

**Exit pending** — Prove disabled-mode denials and isolated positive and negative evidence journeys. List operational restrictions and outstanding approvals for G1–G5 and EV. Do not advance to P06 until acceptance checks pass.

### P06 — Ghana policy and service pricing

- [ ] Reconcile and approve the complete Ghana policy, including component allocation and statutory treatment. Owner-selected draft tariffs and payroll caps are recorded in the proposal.
- [ ] Verify effective versions, independent approval, conflicts, precision and immutable billing snapshots in PostgreSQL. The rate resolver and snapshot helper passed synthetic unit checks. The snapshot helper is not yet wired to a billing command.

**Exit pending** — Complete the financial policy matrix and database checks. Keep unconfirmed values in draft.

### P07 — Direct Vehicle Services intake and historical records

- [ ] Verify signed intake, stable references, concurrent replay, changed payload, outage recovery and private tracking across both services.
- [x] Add a signed direct pricing endpoint with a separate current grant and approved public tariff filtering. Synthetic route checks passed.
- [ ] Verify migration 380, restricted runtime access and actual approved-rate filtering on PostgreSQL.
- [ ] Validate greenfield CSV setup, historical archive import, quarantine, independent reconciliation and retention. Coordinate the RG Platform redirect and legacy access with its owner.

**Exit pending** — Joint synthetic browser and HTTP checks and import reconciliation must pass. Record hosted activation dependencies.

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

- [ ] Close outstanding route and requirement gaps. Run clean installs, builds, typechecks, unit/API, real PostgreSQL, RLS, concurrency, storage, scanning, accessibility, responsive browser, offline and direct booking suites on one candidate. Perform guided staff and external-role UAT and physical camera checks as deferred above. Record failures and skips individually.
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

### 2026-12-27 UTC — central logout fix deployed

- The approved Vercel deployment did not affect the routed Auth service. It was rolled back to `dpl_Dgwz3DkXjjtp48dMsjf4ZUhEW9A6` after live verification failed. The routed service is the existing Cloudflare Worker.
- Auth [PR 69](https://github.com/pekay23/raymond-gray-auth/pull/69) merged as `0d2a14991974aec0c401320891d21443bed5c0e3`. [Production workflow](https://github.com/pekay23/raymond-gray-auth/actions/runs/52029514877) passed and deployed Worker version `a4eb1296-fecb-4f3a-b4fb-2f0135688e9d` at 100%. Rollback reference is `290bf4a7-22a4-4861-8ff0-0054dfe660e3`.
- The live browser received the scoped CSP allowing the VMMS origin. A confirmation reached the VMMS signed-out page with `central=unavailable` after a previously used flow. A fresh sign-in and logout was required to verify the callback end to end.
- Auth and VMMS health returned 200; direct VMMS API returned 403. Hosted lint, unit, security, browser, staging verification and Docker build passed. Local Worker/policy tests 8/8 and Chrome regression 1/1 passed. No database, credential or DNS changes.
- Live verification passed. The owner completed MFA and reached the authenticated VMMS workspace. Sign out opened the shared Auth confirmation. One confirmation returned to `/signed-out` with “You’re signed out” and no `central=unavailable` warning. This verifies the browser return flow. Independent inspection of the central session store was not performed.
- P01 remains closed. No further action is required for this logout check. P02 work remains separate. The next phase owner should use the P02 handoff entry for its remaining release approvals and checks.


### 2026-12-27 UTC — P03 partial implementation, Codex

- Implementation `88a5a32` and full handoff `efd18f7` on `codex/vmms-p03-isolated` in `/tmp/raymond-gray-vmms-p03`. See that handoff for changed files, test evidence and remaining tasks. Main checkout working changes were preserved.
- Head and System Administrator may appoint each other and other existing roles for other people. Neither may elevate themselves to management or place Operator. Operator remains separately controlled. System Administrator may request accounts for Head appointments; requests do not grant roles or signed authority.
- Full disposable PostgreSQL suite: API 233 passed, 1 real S3/ClamAV skip; web 54 passed. PostgreSQL migration/restore and Workerd proofs passed, as did synthetic browser accessibility, typecheck, builds and documentation checks. The first suite found a missing column grant; corrected and reran successfully.
- P03-IDENTITY-CLAIM, P03-ROLE-COVERAGE and P03-DEC-ACCESS remain open. Shared Auth enrollment/claim and recovery contract needs identity owner review; persona and grant acceptance remains incomplete. No deployment, production migration, flags or production records changed. Follow the review branch handoff for the next action.


### 2026-12-27 UTC — P02 production release verified

- The owner approved migration 377 and deployment. Released commit `ffc014df23532cc634d3955a4a72ad678d96dbe2` from `codex/vmms-release-377`. [Hosted verification](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52033056555) passed all five jobs. [Production release](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52033626343) passed all steps.
- The direct migration connection was verified against the production Neon branch and database. Updated the GitHub migration secret to the direct endpoint. The first release attempts stopped before writes. The release corrected the runtime ledger write grants, narrowed vehicle updates to descriptive columns, and granted the three required authority lock functions. These changes were rehearsed on disposable PostgreSQL.
- The bridge API was activated before migration 377. The production ledger moved from 171 to 172 entries. Active API is `76dbf707-5abc-4b84-9182-f677fa59f592` and web is `9368715f-5c1a-4e99-9f59-669de1e5fe40`, both at 100%. No business records were changed by the release.
- Hosted public requests received a Cloudflare challenge. Hosted checks verified deployment versions and database state, and independent local live smoke verified canonical health 200, anonymous session, direct API 403 and the shared Auth MFA redirect. A fresh authenticated browser session and operational acceptance were not verified in this release. AT-20 remains open for that work.
- The previous API rejects ledger 172. Keep the bridge API available for recovery. Do not restore a pre-migration snapshot after writes without reconciling them and obtaining approval. The P03 migration and work remain isolated and were not deployed.
- Release changes are in the commits `6eabf79`, `03180fa`, `ba4e715` and `ffc014d` on the release branch. Changed files since P02 are `.github/workflows/vmms-p02-release-verification.yml`, `.github/workflows/vmms-release-377.yml`, `apps/api/scripts/migrate.ts`, `apps/api/src/cloudflare-production-candidate.ts`, `apps/api/src/workshop.ts`, `scripts/vmms-p01-workerd-proof.mjs`, `scripts/vmms-p02-database-proof.mjs`, `scripts/vmms-release-377-db-check.mjs`, `scripts/vmms-release-377-privileges.mjs` and `scripts/vmms-release-377.mjs`. This handoff and the decision log record the release.
- Next action — resume P03 in `/tmp/raymond-gray-vmms-p03` after inspecting its current uncommitted work. Reconcile the released bridge and privilege changes into the P03 worktree without overwriting its migration 378 or staff changes. Continue P03-IDENTITY-CLAIM after the identity owner reviews enrollment and recovery, then verify P03-ROLE-COVERAGE and P03-DEC-ACCESS. Keep P04 gated.


### 2026-12-27 UTC — P03 local acceptance complete

- Implemented private shared Auth client and worker, pending enrollment reconciliation, explicit Operator activation, owner-controlled bootstrap, unlink and recovery, and isolated partner and management/audit views. Role placements remain separate from signed grants. The [verification report](../verification/p03-staff-access-2026-12-27.md) records evidence and limits.
- Full PostgreSQL API suite passed 236 of 237 tests with one optional real S3/ClamAV test skipped. Web passed 55 of 55. Typecheck, builds, both Wrangler dry runs, docs checks, traceability, phase index and diff checks passed. Browser suspension and activation passed at 390px and 1440px with zero axe violations.
- Disposable PostgreSQL 17 passed 171→172→174 migration, fresh install, concurrent migration and logical restore checks. The Workerd proof passed the exact 174 ledger, restricted runtime, ingress, MFA, site isolation and ACL drift checks. API bundle SHA256 `004077dfd8032d6f76c660f71d7af0044be9c9cff45261ebb6564ab9d87a7212`.
- Preserved the previously released 377 bridge, privilege preparation and release files in this branch. The P03 release requires a separately reviewed compatible rollout and privilege check. A restore after writes requires reconciliation and owner approval.
- No production migration, deployment, identity, invitation, credential, grant or business record was changed. Shared Auth was exercised through a synthetic HTTP fixture. Live service integration, production owner ceremony, sender, recipient verification, support and retention remain subject to identity and deployment owner approval. Hosted CI and staff UAT remain pending.
- Next agent — use the isolated review branch at the documentation commit following `f44aa6c`. Read P04 and the affected requirements and tasks, inventory persona routes, then implement and browser-verify the P04 shared layout, intake and VIN lookup. Preserve the approved visual direction and security boundaries. Stop after P04 and update this file.
- Changed files in `f44aa6c` include the reconciled release files and the following paths.
- `.github/workflows/vmms-p02-release-verification.yml`
- `.github/workflows/vmms-release-377.yml`
- `apps/api/migrations/379_staff_verified_enrollment.sql`
- `apps/api/package.json`
- `apps/api/scripts/migrate.ts`
- `apps/api/scripts/staff-identity-owner-action.ts`
- `apps/api/src/cloudflare-production-candidate.ts`
- `apps/api/src/cloudflare-production-config.ts`
- `apps/api/src/cloudflare-production-ledger.ts`
- `apps/api/src/identity.ts`
- `apps/api/src/migration-checksums.ts`
- `apps/api/src/partner-tasks.ts`
- `apps/api/src/routes.ts`
- `apps/api/src/sensitive-read-audit.ts`
- `apps/api/src/service-requests.ts`
- `apps/api/src/shared-auth-provisioning-client.ts`
- `apps/api/src/staff-account-admin.ts`
- `apps/api/src/staff-account-worker-main.ts`
- `apps/api/src/staff-account-worker.ts`
- `apps/api/src/staff-identity-owner-action.ts`
- `apps/api/src/staff-site-access.ts`
- `apps/api/src/vehicle-learning.ts`
- `apps/api/src/workforce.ts`
- `apps/api/src/workshop.ts`
- `apps/api/test/foundation.test.ts`
- `apps/web/src/api.ts`
- `apps/web/src/pages/staff-accounts.tsx`
- `apps/web/src/pages/staff-site-access.tsx`
- `apps/web/src/partner-tasks.tsx`
- `apps/web/src/workspace-navigation.test.ts`
- `apps/web/src/workspace-navigation.ts`
- `apps/web/src/workspace.tsx`
- `docs/architecture/operator-account-administration.md`
- `docs/architecture/shared-auth-provisioning-contract.md`
- `docs/architecture/shared-auth-provisioning.md`
- `docs/architecture/staff-access-matrix.md`
- `docs/architecture/staff-identity-owner-runbook.md`
- `docs/decisions/review-register.md`
- `docs/delivery/decisions.tsv`
- `docs/delivery/implementation-tracker.md`
- `docs/delivery/tasks.json`
- `docs/requirements/requirements.json`
- `docs/verification/p03-staff-access-2026-12-27.md`
- `docs/verification/phase-acceptance-index.json`
- `scripts/vmms-p01-workerd-proof.mjs`
- `scripts/vmms-p02-database-proof.mjs`
- `scripts/vmms-p03-browser-proof.mjs`
- `scripts/vmms-release-377-db-check.mjs`
- `scripts/vmms-release-377-privileges.mjs`
- `scripts/vmms-release-377.mjs`
- `docs/delivery/VMMS-HANDOFF.md` — this checkpoint.


### 2026-12-27 UTC — P04 local acceptance complete

- Implemented the shared route descriptions, corrected partner navigation placement and compact sidebar behavior, and improved the intake review and conditional specialist fields. Request conversion displays the requested work and preserves drafts across a stale-version review.
- Service history now distinguishes ambiguous suffixes from no match. The new web client opts into `includeMatchState=true` and older clients retain their response shape. Review API-first release ordering before deployment.
- PostgreSQL 17 API suite passed 236 of 237 with one existing real S3/ClamAV test skipped. A focused rerun passed the deterministic leading-zero VIN collision case. Web passed 56 of 56. Typecheck, builds, documentation checks, traceability, phase index and diff checks passed. The build reports a large-chunk warning.
- Browser proofs passed five viewport profiles, 35 workspace route labels, owner empty and partner isolation, eight persona navigation profiles, and actual 200% and 400% Chromium zoom. Intake axe checks reported zero violations. Route sweep used synthetic 503 responses. See [P04 evidence](../verification/p04-portal-reception-2026-12-27.md).
- P04-DEC-INTAKE, P04-SHELL-ROUTES and P04-VIN-LOOKUP are verified. Requirement statuses remain independent. Full staff UAT, hosted checks and physical camera testing remain open. No production data, migration, deployment or permissions changed.
- Implementation commit `998cbe8` changed `apps/api/src/routes.ts`, `apps/api/src/service-history.ts`, `apps/api/test/foundation.test.ts`, `apps/web/package.json`, `apps/web/src/api.ts`, `apps/web/src/pages/intake.tsx`, `apps/web/src/pages/reception.tsx`, `apps/web/src/pages/service-history.tsx`, `apps/web/src/styles.css`, `apps/web/src/workspace.tsx`, `apps/web/src/workspace-pages.ts`, `apps/web/src/workspace-pages.test.ts`, and the three `scripts/vmms-p04-*-proof.mjs` files.
- The following documentation commit updates this handoff, `docs/delivery/decisions.tsv`, `docs/delivery/implementation-tracker.md`, `docs/delivery/tasks.json`, `docs/requirements/requirements.json`, `docs/verification/phase-acceptance-index.json` and `docs/verification/p04-portal-reception-2026-12-27.md`.
- Next agent — start P05 on this review branch. Read the P05 checklist, `P05-DEC-SAFETY`, the evidence service contracts and controlled procedure decisions. Run the disabled-service denial tests first. Inventory isolated storage and scanner configuration without exposing secrets. Exercise scan failure, timeout, quarantine, retry, linkage, access audit and restore only against authorized isolated services. Keep unapproved procedures and HV restrictions fail-closed. Record missing service approvals and stop after P05 or its verified blocker. Do not deploy or advance beyond P05 in that session.

### 2026-12-27 UTC — P03 production release verified

- Production deployed exact source `d16aa3d040ecb480ad8111e1dc8b200ddfd32c99` from `codex/vmms-p03-release`. [Hosted verification](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52081131735) and [release](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52081494442) passed. The release includes only the isolated P03 work. P04 remains unreleased.
- The first attempt [failed](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52079863207) on function grant permissions. Its migration transaction rolled back at 172 entries. The previous API was restored and health verified. Grants now precede ownership transfers and session functions are replaced under their owner. A disposable PostgreSQL 17 test with a restricted NOINHERIT migrator passed 172→174 and verified runtime function grants.
- Production preflight passed at 172 and postflight passed at 174. Migrations 378 and 379 applied. API version `4fc4a3bf-8723-404e-8b88-dc27ea1837d9` and web version `f06ac45e-e5cf-422d-8e59-8772f70ddfa8` each have 100% traffic. Independent public checks returned health 200 JSON ready, session 200 unauthenticated, and OIDC 302 to `https://auth.raymond-gray.org` requesting MFA. The protected direct API returned 403 as configured. Hosted smoke encountered the Cloudflare challenge, so local smoke supplied the public evidence.
- Full hosted application checks, restricted migration proof, bridge and final Workerd proofs passed. Earlier local PostgreSQL API suite passed 236/237 with one optional S3/ClamAV test skipped, and web passed 55/55. Live authenticated staff enrollment and staff UAT remain unverified.
- No real invitations, staff accounts, business records or notifications were created by the release. The schema migration updated the approved role-placement configuration. Production identity worker credentials, sender, recipient verification, recovery ceremony and operational approvals remain pending. Keep the worker disabled until those approvals and checks are complete.
- Release commits after `c5836e8` are `235a460`, `00f8dbd`, `1c4f183` and `d16aa3d`. The earlier verification-only commit is `3006e55`. No P04 code was deployed.
- Changed files in the release series
  - `.github/workflows/vmms-p03-release-verification.yml`, `.github/workflows/vmms-release-p03.yml`
  - `apps/api/migrations/378_staff_site_access_lifecycle.sql`, `apps/api/migrations/379_staff_verified_enrollment.sql`, `apps/api/src/migration-checksums.ts`
  - `apps/api/src/routes.ts`, `apps/api/src/staff-account-admin.ts`, `apps/api/test/foundation.test.ts`, `apps/web/src/pages/staff-accounts.tsx`
  - `scripts/build-p03-release-bridge.mjs`, `scripts/vmms-p01-workerd-proof.mjs`, `scripts/vmms-p03-production-preflight.mjs`, `scripts/vmms-p03-restricted-migration-proof.mjs`, `scripts/vmms-release-p03.mjs`
  - `docs/delivery/VMMS-HANDOFF.md` records this release.
- Next agent — preserve the isolated P04 worktree and reconcile the P03 release fixes before any P04 deployment. Recheck API-first compatibility against the live 174 ledger and obtain review of the exact P04 release. Continue the documented P05 local work only on its own branch after inspecting current changes. Leave identity activation and staff UAT open until evidence and approvals exist.

### 2026-12-27 UTC — P04 production deployment

- Owner requested deployment. Production had advanced to P03 while the release was being prepared. Rebased the reviewed P04 code onto production source `d16aa3d`, preserving the existing migration and security baseline. Release source `eecf407` plus asset routing fix `83032a3d4ab3d849d76651751b576598ea5b9835` contains the deployed code.
- API Worker `e4a90580-6f3b-4679-98d3-f1af0bb1e7d6` and web Worker `3eb5f3f7-2d50-4a02-804e-83c7abd11070` are active at 100%. The first web version `515dd271-cfb1-4f7a-abe0-2405599bb07b` returned 404 at the homepage. Corrected the asset directory to `dist/client`, deployed web only and verified the corrected version.
- Production checks passed for homepage and signed-out HTML, JavaScript and CSS assets, ready JSON health, anonymous session, shared Auth MFA redirect and direct API denial. Release script verified active versions and bindings. No production migration, data writes, credential changes or notifications were performed.
- Disposable PostgreSQL 17 API tests passed 236 with one real S3/ClamAV skip. Web tests passed 56. Typecheck, builds, browser/axe and zoom proofs passed. Real authenticated staff workflows and physical camera UAT remain unverified. The previous P03 rollback versions are API `4fc4a3bf-8723-404e-8b88-dc27ea1837d9` and web `f06ac45e-e5cf-422d-8e59-8772f70ddfa8`.
- Changed release files are listed by `git diff --name-only d16aa3d..83032a3`. This documentation checkpoint adds P04 tracker and evidence updates. Next agent should begin P05 using the checklist above and preserve the live release and unrelated main checkout changes. Obtain approvals before activating real evidence storage or scanning.

### 2026-12-27 UTC — P05 partial verification

- Implementation commit `81eed35171a95c33bd197e04d797ffde9181221b` in `/tmp/raymond-gray-vmms-p05` adds the production evidence boundary, early upload denial and G1–G5 next-action guidance. No new visual direction was introduced.
- Changed `apps/api/src/cloudflare-api.ts`, `apps/api/src/evidence-worker.ts`, `apps/api/src/evidence.ts`, `apps/api/src/routes.ts`, `apps/api/test/evidence-production-disabled.test.ts`, `apps/web/package.json`, `apps/web/src/pages/work-order.tsx`, `apps/web/src/safety-gate-guidance.ts` and `apps/web/src/safety-gate-guidance.test.ts`.
- Targeted API units passed 21/21 and 13/13. Gate guidance passed 1/1. Typechecks, builds, traceability, docs and phase-index checks passed. The web suite had 12/57 failures from denied loopback listeners. Scanner tests had 9/10 failures for the same reason. PostgreSQL initdb failed with shmget permission denied. Real storage, scanner, database and browser acceptance remain unverified.
- The documentation checkpoint updates `docs/delivery/tasks.json`, `docs/delivery/implementation-tracker.md`, `docs/verification/phase-acceptance-index.json`, `docs/delivery/decisions.tsv`, `docs/verification/p05-evidence-technical-readiness-2026-12-27.md` and this handoff. No requirement was marked verified. Production deployment, migrations, records, credentials and notifications were untouched.
- Next agent — resume P05 in the isolated clone. Follow the P05 report and existing evidence contracts. Use a disposable PostgreSQL cluster and the isolated evidence compose profile on an authorized test host. Run the full API/web, real scanner/storage, restore and browser checks. Resolve failures, confirm operational restrictions and record evidence. Keep production disabled and seek owner approval for outstanding operational controls. Advance only after the P05 exit checks pass.

### 2026-12-27 UTC — P06 and P07 partial implementation

- The owner requested P06 then P07 with P05 integration checks deferred. P05 remains open and production safety/evidence restrictions remain in force.
- Commit `25961c4` adds rate resolution and serializable source snapshots in `apps/api/src/service-pricing.ts` and tests in `apps/api/test/service-pricing.test.ts`. Snapshot integration into a billing command remains open.
- Commit `79ce91e` adds direct signed pricing, the separately scoped grant and migration 380. It updates the migration manifest, checksum, candidate preflight, migration runner, rate read, direct route, route and persistence tests, three database/Workerd proof scripts and the direct contract document. See `git show --stat 79ce91e` for exact paths.
- The final targeted API run passed 28/28, including the additional routine tariff example. Typechecks, builds, manifest/checksum checks, docs and traceability passed. Migration SQL and integration fixtures remain unexecuted because PostgreSQL shared memory and loopback listeners are denied in this sandbox.
- The documentation checkpoint updates this handoff, tasks, generated tracker and phase index, decision log and the P06/P07 verification report. No requirement was marked verified. The production database, credentials, rates, grants, data and deployments were untouched.
- Next agent — run the P06/P07 report’s isolated PostgreSQL and restricted-role tests, including migration 380 and published-rate filtering. Complete financial decisions with Finance, joint service retry and historical import reconciliation. Retain P05’s outstanding checks and do not deploy until the exact release is approved.

### 2026-12-27 UTC — additional P05–P07 verification

- Targeted API tests for disabled production evidence, pricing calculations and direct booking contracts passed 16/16. API and web typechecks passed using the existing main-checkout web dependencies linked into the isolated checkout. This does not establish a clean lockfile install. An offline install attempt failed because the package cache was outside the writable sandbox.
- CodeGraph sync and affected-test selection completed. The existing local Graphify graph was queried without a model backend.
- The existing uncommitted change to `apps/api/test/vehicle-services-booking-persistence.integration.ts` adds function privilege and cross-site assertions and corrects the booking fixture. It is preserved for review and has not been run against PostgreSQL. No new commit was created.
- PostgreSQL, real storage/scanning, restore, browser and joint-service acceptance remain unverified in this session. Previous attempts encountered sandbox permission denials. P06 billing snapshot integration and owner-approved financial policy remain open. P07 historical reconciliation and coordinated service integration remain open.
- No production deployment, data, credentials, grants, migrations or notifications changed. No phase or requirement was marked complete.
- Next agent — on an approved execution host, run the disposable PostgreSQL migration 380 and restricted-role booking fixture, then the isolated storage/scanner and restore proofs. Review P06 financial decisions with the owner before implementing any unresolved billing policy. Run joint P07 retry and import reconciliation checks. Record actual outcomes here before advancing.

### 2026-12-27 UTC — P08/P09 partial implementation and verification

- The owner requested completing phases one by one from P08. P08 and P09 remain open. P10 onward has not been started in this session.
- Updated current workshop gate guidance and duplicate partner-claim conflict handling. Corrected G5 release-version handling, shared locks, grant checks, duplicate handover and net settlement. Added candidate migration 381 with scoped grant locking and invoice visibility. Multiple invoices and guarantees remain subject to review.
- Focused gate, G5, billing and readiness tests passed 19/19 using synthetic data. API typecheck, docs and traceability checks, phase index, 176 migration checksums, proof-script syntax and diff checks passed. PostgreSQL, RLS, race, real-service and browser acceptance remain unverified. See [P08/P09 evidence](../verification/p08-p09-operations-finance-2026-12-27.md).
- Changed source, tests, migration and proof scripts are visible in `git status --short` in the isolated checkout. Trackers and this handoff were updated. Implementation commit `58a7ce2` records the reviewed source changes. No deployment was made. The pre-existing P07 fixture change remains uncommitted.
- Next agent — run the disposable PostgreSQL proofs through migration 381 on an approved host. Verify P08 assignment conflicts, partner isolation, current scope and independent release, then P09 net settlement, refund/hold races, duplicate handover, financial documents and browser screens. Fix failures and record evidence before advancing to P10. Preserve P05–P07 open checks and obtain owner decisions for live financial rules. Do not deploy or change production data.

Implementation files in `58a7ce2`

- `apps/api/migrations/381_vehicle_g5_handover_grant.sql`
- `apps/api/scripts/migrate.ts`
- `apps/api/src/cloudflare-production-candidate.ts`
- `apps/api/src/cloudflare-production-ledger.ts`
- `apps/api/src/migration-checksums.ts`
- `apps/api/src/partner-claims.ts`
- `apps/api/src/vehicle-g5-handover.ts`
- `apps/api/src/workshop.ts`
- `apps/api/test/foundation.test.ts`
- `apps/api/test/vehicle-g5-handover.test.ts`
- `apps/api/test/workshop-gate-guidance.test.ts`
- `scripts/vmms-p01-workerd-proof.mjs`
- `scripts/vmms-p02-database-proof.mjs`
- `scripts/vmms-p03-restricted-migration-proof.mjs`

Documentation checkpoint files

- `docs/delivery/VMMS-HANDOFF.md`
- `docs/delivery/tasks.json`
- `docs/delivery/implementation-tracker.md`
- `docs/delivery/decisions.tsv`
- `docs/verification/phase-acceptance-index.json`
- `docs/verification/p08-p09-operations-finance-2026-12-27.md`

The documentation checkpoint follows the implementation commit. The isolated uncommitted `apps/api/test/vehicle-services-booking-persistence.integration.ts` is preserved separately.

### 2026-12-27 UTC — P10–P13 started

- P10 adds synthetic HR self-access and denial tests. Migration 231 already provides the self-profile policy. The proposed duplicate migration was omitted after reviewing the existing permissive policies.
- P11 validates exact nonnegative PostgreSQL amounts and gross limits. Existing posting includes top-ups; corrected statements still require reconciliation.
- P12 checks stored report digest, signature and key fingerprint before preparing assessment and post-repair downloads. This establishes internal consistency only.
- P13 adds candidate hashing and a release-evidence checker for missing, stale, failed, duplicate or mismatched commands and logs. Existing results failed the new check as expected. The full run remains pending.
- Fourteen focused API tests and two release-evidence tests passed. API typecheck, docs, traceability, phase index, script syntax and diff checks passed. CodeGraph and local code-only Graphify were refreshed.
- No PostgreSQL, browser, real signing, restore, staff UAT, device or deployment proof was obtained. No phase or requirement was marked verified. Production data and configuration remain untouched.
- Implementation commit `0e44010` contains the source and test changes. Documentation updates follow in the checkpoint commit. The pre-existing P07 fixture change remains uncommitted.
- Next agent — follow the First action above and the [P10–P13 report](../verification/p10-p13-start-2026-12-27.md). Keep P05–P09 open, obtain real test evidence and owner decisions, and do not release production changes without approval.

Implementation files in `0e44010`

- `apps/api/src/ev-assessment-case.ts`
- `apps/api/src/ev-assessment-decisions.ts`
- `apps/api/src/ev-report-document.ts`
- `apps/api/src/vehicle-payroll-payables.ts`
- `apps/api/test/ev-report-integrity.test.ts`
- `apps/api/test/vehicle-hr.test.ts`
- `apps/api/test/vehicle-payroll-payables.test.ts`
- `package.json`
- `scripts/check-release-evidence.mjs`
- `scripts/release-checks.mjs`
- `scripts/release-evidence-fingerprint.mjs`
- `scripts/release-evidence.test.mjs`
- `scripts/verify.mjs`

Documentation checkpoint files

- `docs/delivery/VMMS-HANDOFF.md`
- `docs/delivery/tasks.json`
- `docs/delivery/implementation-tracker.md`
- `docs/delivery/decisions.tsv`
- `docs/verification/phase-acceptance-index.json`
- `docs/verification/p10-p13-start-2026-12-27.md`

### 2026-12-27 UTC — Implementation audit

- [Implementation backlog](implementation-gaps.md) separates confirmed gaps, investigation leads, verification and approvals. All 283 nonterminal implementation ticket IDs were indexed once. No phase or requirement status changed.
- Changed only this handoff and docs/delivery/implementation-gaps.md in the documentation checkpoint following 9140ea8. Preserved the existing uncommitted P07 fixture. No application test, deployment or production change. Existing approvals remain outstanding.
- Next agent should implement the P05 readiness work above. Use the backlog for later phases and keep each acceptance decision independent.

### 2026-12-27 UTC — P05 readiness projection

- [x] Added service-class policy, controlled revision, accepted policy evidence and latest assignee qualification checks to the readiness view. Synthetic checks passed. The view remains blocked and cannot issue approval.
- Commit `cfd6aeb` changes `apps/api/src/vehicle-task-class.ts`, `vehicle-closeout-commands.ts`, `workshop.ts`, `work-order-completion-readiness.ts` in the same directory and `apps/api/test/work-order-completion-readiness.test.ts`. Documentation checkpoint updates this handoff and implementation-gaps.md. The pre-existing P07 fixture edit is unchanged.
- 14/14 tests passed across work-order completion readiness, vehicle closeout readiness, workshop guidance and disabled production evidence. API typecheck and diff checks passed. The adapter test checks argument binding only. SQL, restricted-role visibility and browser rendering remain unverified.
- Next agent should test approved, expired and withdrawn documents, missing evidence, superseded qualifications and cross-site denial on disposable PostgreSQL. Then complete the remaining P05 checks in the backlog. Preserve independent G2 and sign-off controls. Storage, scanning, restore and operational approvals remain open. No deployment, production changes or phase advancement.

### 2026-12-27 UTC — P05 vehicle and Supervisor readiness

- [x] Synthetic checks for exact powertrain, model and service task class, empty scope, null powertrain, restrictions and Supervisor grant guidance. API typecheck and 16/16 focused readiness, closeout, guidance and production evidence denial tests passed after correcting nullable powertrain handling.
- Commit `bb7e1e9` changed `apps/api/src/work-order-completion-readiness.ts`, `apps/api/src/workshop.ts` and `apps/api/test/work-order-completion-readiness.test.ts`. Documentation checkpoint changes only this handoff and `docs/delivery/implementation-gaps.md`. P07 fixture edit preserved.
- The projection checks writable membership and latest Supervisor completion authority. It cannot grant execution or clear G2. SQL, RLS and browser behavior remain unverified. The command path still needs independent review for scope parity. No production changes or approvals. P05 remains open. Follow First action above.

### 2026-12-27 UTC — P05 equipment and HV prerequisite guidance

- Commit `51637f8` keeps calibration, pre-use equipment, training and HV authorization visible as explicit fail-closed prerequisites. EV work receives HV-specific guidance. The current schema has no authoritative equipment, calibration, pre-use or HV permit records, so no readiness clearance was added.
- Eight focused readiness tests passed. API typecheck and diff checks passed. PostgreSQL, RLS and browser verification remain unverified. Commit `f950a86` records the implementation-backlog clarification. No production changes occurred.
- Next agent should either implement an owner-approved contract for these missing records or retain the blockers and proceed to the remaining P05 storage, scanning and restore work. Do not infer technical authority from learning records or from a Supervisor grant.

### 2026-12-27 UTC — P06 tariff source preparation

#### Follow-up checkpoint after 53ba67c

- [x] Commit 2d2f6b3 in /tmp/raymond-gray-vmms-p05 updated apps/api/src/service-pricing.ts, apps/api/src/vehicle-billing-commands.ts and apps/api/test/service-pricing.test.ts. Reject UUID case variants for duplicate evidence and totals outside the existing 18-digit contract. Added an approval guard for stored duplicates. Updated this handoff in both checkouts. Preserved the P07 fixture.
- 12/12 focused tests, API typecheck, project status, phase index, traceability and diff checks passed. With database URLs unset for isolation, foundation failed during URL validation and billing PostgreSQL skipped. Docker socket access denied. Approval guard, concurrency and rollback remain unverified.
- P06 remains open. Migration 059 records activity without approved billable minutes. Migration 222 lacks a tariff snapshot. The generic proposal still takes supplied amounts. Confirm service mapping, payer evidence and precision rules, then derive amounts from scoped records and persist an immutable rate snapshot atomically. Finance and release approvals remain outstanding. No deployment or production changes.

#### Earlier helper work

- Commit `9186922` adds `prepareTariffBillingSource` in `apps/api/src/service-pricing.ts`. It resolves no database records and creates no charge. It derives an exact amount from one approved effective rate and preserves the complete price snapshot for later independent billing approval. Shared customer and payer evidence IDs are rejected.
- 10/10 service-pricing tests passed. API typecheck, CodeGraph sync, affected-test selection and diff checks passed. PostgreSQL and billing-command integration remain unverified and unimplemented. No rates, tax rules, payer terms or production records were changed.
- Next agent should connect this helper to an authorised server-side visit/time/consent query only after the existing billing command contract and Finance decisions support it. Keep unresolved policy, rounding and statutory treatment blocked. P05 remains open.

### 2026-12-27 UTC — Team Lead workspace review

- Reviewed the local synthetic Team Lead screens and simplified intake, planning and management controls according to assignment. See [the review](../verification/team-lead-workspace-review-2026-12-27.md).
- Web typecheck, 58 web tests, web build and the disposable PostgreSQL UI-only work-plan browser journey passed. The initial browser run failed on a collapsed section; the test was updated and the rerun passed. PDF extraction remains unverified in this run.
- No production changes or approvals. Role-specific presentation does not change server authorization. Existing wider verification and staff acceptance remain open.

### 2026-12-27 UTC — Local PDF verification

- Installed Poppler 26.12.0 with Homebrew. Verified `pdftotext -v` and `pdfinfo -v`.
- `VMMS_BROWSER_OUTPUT_NAME=team-lead-full-pdf node --import tsx scripts/vmms-local-journey-runner.mjs --check=work-plan-browser` passed all 86 checks with PDF inspection enabled. [Results](../verification/team-lead-full-pdf/results.json). No production changes.

### 2026-12-27 UTC — PDF and export visual review

- Reviewed rendered synthetic PDFs for work-order, workshop service, task progress, maintenance checklist, service-centre overview and signed EV assessment/post-repair reports. Corrected crowded print fields, overview footer overflow and post-repair section layout.
- Full work-plan browser journey passed 86 checks. Checklist and overview browser checks, CSV template download, disposable PostgreSQL billing/ledger CSV assertions, EV signature tests and typecheck passed.
- [Review and sample PDFs](../verification/report-visual-review-2026-12-27.md). No production changes or staff acceptance.

### 2026-12-27 UTC — Report branding and partner references

- Embedded the approved wordmark in new VMMS report, invoice and receipt PDFs. Removed redundant header branding and replaced former partner references in live learning guidance and synthetic report fixtures. Historical source provenance remains in docs/sources.
- The branded disposable PostgreSQL browser journey passed 86 checks. Vehicle learning, checklist, overview, financial PDF and EV signature checks passed. Typecheck and diff checks passed.
- [AutoSales integration assessment](../verification/report-brand-and-autosales-review-2026-12-27.md) covers standalone, linked and presentation reuse options. No cross-system integration, production records or existing issued PDFs changed. Supervisor is the next workshop role.

### 2026-12-27 UTC — Payment receipt layout

- Redesigned the receipt header, amount panel and payer/issuer columns using existing receipt data. Synthetic PDF rendering, visual inspection, typechecks and diff checks passed. Payment method, external reference and balance remain omitted pending appropriate data access. See the [receipt review](../verification/report-brand-and-autosales-review-2026-12-27.md). No issued documents or production records changed.

### 2026-12-27 UTC — Supervisor workspace
- Reviewed the logged-in synthetic Supervisor browser session and simplified the assigned-job queue and work-order presentation. Kept upstream controls available in expandable sections with existing server checks.
- Full disposable PostgreSQL work-plan browser journey, 59 web tests, typechecks and diff checks passed. [Supervisor review](../verification/supervisor-workspace-review-2026-12-27.md).
- Technical completion and release remain blocked pending their separate requirements. No production changes or grant changes were made.

### 2026-12-27 UTC — Quality Inspector workspace

- Reviewed the supplied Quality Inspector PDF and focused the role's work-order view on repair items, evidence and holds. Removed intake and customer-request shortcuts for the quality-only role.
- Added a site-local daily report of recorded independent inspection decisions and newly opened holds, with grant enforcement and read audit. No new sign-off authority was created.
- Disposable PostgreSQL report checks, Chrome sign-in and responsive checks, full test suite, build and P02 migration rehearsal passed. [Review and limits](../verification/quality-inspector-workspace-review-2026-12-27.md).
- Migration 382 remains local and outside the pinned production ledger. Populated report browser review, inspection sign-off UI and staff acceptance remain pending. No production changes were made.

### 2026-12-27 UTC — Quality report access correction

- Removed the independent-signing grant requirement from report reads. Active site Quality Inspectors and Heads can read the report, and unrelated roles remain denied. Inspection signing retains its existing grant check.
- Targeted PostgreSQL report checks, Chrome sign-in and responsive report checks, typecheck and diff checks passed. The previous local API instance retains its old behavior; use the newly started local workspace for verification.

### 2026-12-27 UTC — Service Advisor and role navigation
- Reviewed the live synthetic advisor workspace. Added a focused advisor job view and the active site role beneath the workspace name. Reduced customer-care shortcuts for workshop-only roles while preserving Sales request recording.
- Seven synthetic workshop-role navigation checks and the advisor Chrome walkthrough passed. Typecheck, 61 web tests, build, isolated quality-report check and diff checks passed.
- [Review](../verification/service-advisor-workspace-review-2026-12-27.md) records remaining role gaps. Parts & Inventory is next. A local test account is available in the newly started workspace. No production changes were made.

### 2026-12-27 UTC — Complete local role selector
- Expanded the interactive synthetic selector to cover all 27 active database role profiles. Creator, Peer and Other Tenant appear under Test scenarios with their actual roles. Other Tenant is now a Head in a separate organisation.
- Verified 29 synthetic account sign-ins, three scenario browser journeys, selector coverage and cross-tenant denial in both directions on a disposable instance. Typecheck, web tests and diff checks passed. [Role coverage](../verification/role-account-coverage-2026-12-27.md).
- No technical or financial grants, partner agreements, or production data were created.

### 2026-12-27 UTC — Head of Service Centre workspace

- Reviewed the local Head workspace and job. Corrected the pilot navigation shortcut and made scoped checklist records readable without a review grant. Recording a review still requires the existing grant.
- Disposable PostgreSQL suite, Chrome checks, typechecks, build and diff checks passed. One API test was skipped. The browser's default Edge channel was unavailable. [Review and limits](../verification/head-workspace-review-2026-12-27.md).
- Combined-role staffing decisions are deferred. No production changes or authority grants were made. The earlier local API process does not include the read-access correction.

### 2026-12-27 UTC — Head follow-up

- Corrected open-hold counts and filters after resolution, preserved microseconds in site activity pagination, and linked overview to site activity and staff messages.
- PostgreSQL regression suite, local Chrome Head walkthrough, typecheck, build and diff checks passed. [Updated review](../verification/head-workspace-review-2026-12-27.md).
- Post-release Head inspection remains unavailable pending approved criteria and authority. Complete audit coverage and staff acceptance remain open. No production changes.

### 2026-12-27 UTC — Staff assignment editing

- Added Edit reporting and Add role controls to existing staff entries for writable role managers. Reporting changes reuse the versioned assignment command and retain history. Replacing a role involves saving the new role and then ending the old one.
- The existing API tests cover reporting revisions, cycles, stale versions and site isolation. Chrome synthetic workforce checks cover edit, add, ending and read-only controls. Typecheck, build and diff checks passed. No production data changed.

### 2026-12-27 UTC — Finance overview access message

- The Head navigation can expose the finance overview, but the report requires both current `finance.report.read` and `finance.invoice.read` grants. Updated the denied state to explain the site-scoped financial permissions and review path, without changing authorization.
- `node scripts/vehicle-finance-report-access-browser.mjs`, `bun run typecheck`, `codegraph sync` and `git diff --check` passed. Browser checks used synthetic responses. No grants or production records changed.

### 2026-12-27 UTC — Local finance report test access

- At the owner's request, added only `finance.report.read` and `finance.invoice.read` to the synthetic Head (browser-creator) in the disposable local workspace at port 49467, site 3a9821b9-fdd1-45bd-b232-babfa6579b9f. Both grants expire after eight hours. No financial approval or payment permissions were added.
- Reloaded the existing browser report and verified the access restriction cleared. The report shows “No posted finance records.” The temporary grant was applied only to the isolated fixture database and is not an operational authority decision.

### 2026-12-27 UTC — Workspace header and local finance examples

- Simplified the mobile workspace header, keeping the approved logo and navigation. The workspace name and active role are grouped below the brand, with accessible role text.
- Seeded the existing disposable local browser site with two synthetic issued invoices, one verified payment, one allocation and one receipt using the billing command contracts. The additional test-only actor grants expire after eight hours. The fixture policy and evidence references are synthetic and have no operational authority.
- `node --import tsx scripts/seed-local-finance-examples.ts --run-local-synthetic` passed. The script is restricted to the identified disposable container, database and site and refuses duplicate policies. Its temporary database login was removed.
- The existing browser displayed two invoices, GHS 1,050 invoiced, GHS 300 allocated and GHS 750 outstanding. The header was visually checked. `bun run typecheck`, `bun run build`, `codegraph sync` and `git diff --check` passed. No production data or external payment was used.

### 2026-12-27 UTC — Finance amounts

- Vehicle finance overview now formats GHS values as GH₵ with two decimal places using the existing exact integer formatter. Other currencies retain their original currency and precision because no conversion rate is configured.
- The synthetic Chrome report check, 61 web tests, typechecks, CodeGraph sync and diff checks passed. Stored amounts remain in minor units.

### 2026-12-27 UTC — Employment and attendance review
- Staff can read their own attendance. Reading another employee's attendance requires a current site-scoped `hr.record.read` or `hr.attendance.review` grant. Role names do not grant approval. Employment decisions require `hr.record.approve`, attendance corrections require `hr.attendance.review`, and leave decisions require `hr.leave.review`. Restricted documents require separate `hr.document.read` authority.
- Added read-only access to the synthetic Head, Finance Billing, Finance Approver, Billing, HR and Compliance Records HR accounts in a new disposable local workspace. Three synthetic employment profiles and five attendance events were created using application commands. Only the synthetic HR preparer and compliance approver received the respective employment decision grants. Test grants expire after eight hours. No production authority or data changed.
- Fixed cross-employee attendance reads for record-read grants and added employee names to the selection. Fixed desktop sidebar link alignment and overflow.
- `node --import tsx scripts/vmms-local-journey-runner.mjs --interactive --no-open --seed-hr-examples` started the disposable workspace. Chrome automation signed into all six accounts and loaded the attendance selector without an access error. The earlier workspace uses the older API and does not pick up these changes.
- `bun run typecheck`, `bun run build`, `codegraph sync`, `codegraph affected apps/api/src/vehicle-hr.ts apps/web/src/vehicle-admin-workflows.tsx apps/web/src/styles.css` and `git diff --check` passed. Full test run passed 273 API and 61 web tests, with one API test skipped. Build reported the existing large-chunk warning. Production role grants and UAT remain unverified.

### 2026-12-27 UTC — Actor attribution and attendance location
- Staff commands record actor, operation, target, reason and state in the domain event alongside the mutation, receipt and outbox in one transaction. The authority and qualification registries now also have immutable database audit entries for insert, update and delete. Administrative sessions record the database principal and any declared grant or assessment actor separately. An administrative principal alone cannot establish which human operated it. Registry audit snapshots are restricted to database administration.
- The personal employment profile now offers Clock in and Clock out. Staff explicitly consent before requesting device location through the browser permission prompt. A denied or unavailable location can be declined and attendance recorded without location. Location is collected for the individual entry only and consent resets after saving.
- Location is stored separately with the staff attendance entry and accuracy. It is not a verified site-presence certificate. No geofence, background tracking, mandatory location rule, or reviewer access to raw coordinates is enabled. Site coordinates, retention, access and a policy for disputed or inaccurate readings require review before operational use.
- Local synthetic browser workspace: `node --import tsx scripts/vmms-local-journey-runner.mjs --interactive --no-open --seed-hr-examples`. Chrome tested consent gating and simulated location on both the attendance page and personal profile. Database checks confirmed the location, matching actor event and registry audit records. Registry insert/update/delete and immutability were probed in a rolled-back transaction.
- `bun run test` against a fresh disposable PostgreSQL 17 container passed 275 API and 61 web tests, with one API test skipped. `bun run typecheck` passed. Production migration ledger and production data remain unchanged.

### 2026-12-27 UTC — Human-readable attribution
- HR requests display employee, requester and reviewer names. EV assessment revisions display the recording staff member’s name. Existing IDs remain in the stored records and authorization checks.
- Names are resolved from current staff profiles. Missing names display “Staff name unavailable”. Historical name snapshots are not introduced by this change.
- `bun run typecheck`, `codegraph sync`, `codegraph affected apps/api/src/vehicle-hr.ts apps/api/src/ev-assessment-case.ts apps/web/src/vehicle-admin-workflows.tsx apps/web/src/ev-assessment.tsx` and `git diff --check` passed.

### 2026-12-27 UTC — Personal attendance history and denied GPS
- Fixed the denied/unavailable location flow to clear consent automatically and enable clocking without location. While consent is active, the clock requires a successful location reading. The page explains device settings can be checked and retried.
- My employment and pay now shows dated clock-in/out history in the site time zone. The personal profile link is available to account-only staff as well. An approved employment profile is required for clocking.
- Chrome verified simulated permission denial, clocking without location and the dated history. `bun run typecheck`, `bun run build`, `codegraph sync`, `codegraph affected apps/web/src/vehicle-payroll-me.tsx apps/web/src/vehicle-admin-workflows.tsx apps/web/src/workspace.tsx apps/api/src/vehicle-hr.ts` and `git diff --check` passed.

### 2026-12-27 UTC — Mobile attendance and independent review
- Clock-in now requires consented device location and a declared work context. Office, workshop, client, pickup and roadside work are supported. No fixed geofence is assumed. Clock-out location remains optional.
- The authorised attendance reviewer can inspect the selected employee’s location evidence for a chosen month and record a separate verified or unverified decision with a reason. The reviewer cannot review their own entry. Decisions are audited and do not automatically change payroll. The view is limited to 100 entries per month.
- A Clock in button appears on Today and the clock page is available in the internal staff navigation. The local Chrome session was opened for the user. Actual device location permission remains under browser and OS control.
- `bun run test` with disposable PostgreSQL 17 passed 276 API and 61 web tests, with one API test skipped. Chrome verified the homepage link, required consent, simulated GPS, roadside context and dated history. `bun run typecheck` passed.
- Local migrations 383–385 remain outside the production ledger. No production data or deployment changed. Location retention, operational review procedures and any payroll consequences remain for approval.

### 2026-12-27 UTC — Test employment profiles
- The local fixture had only three employment profiles. Seeded the remaining 27 primary-site accounts in the user’s port 53277 workspace, plus the separate tenant and second-site accounts using independent synthetic HR decisions. The primary site now covers all 28 selectable accounts.
- Repaired the Chrome fixture at port 53900 as well. Future seeded workspaces create profiles for all role accounts, including separate site and tenant profiles with separate synthetic reviewers.
- `node --import tsx scripts/seed-local-missing-employment.ts --run-local-synthetic` and the same command with `--fixture=chrome` passed. The script is restricted to the two identified disposable databases. The Head’s live attendance page was reloaded and showed the clock and location controls.
- A fresh seeded workspace started successfully with `node --import tsx scripts/vmms-local-journey-runner.mjs --interactive --no-open --seed-hr-examples`. No production data or authority changed.

### Local staff messages availability check
The interactive synthetic runner now explicitly enables staff messaging in its disposable test runtime. The production gate remains unchanged pending REV-042. Clarified the unavailable message to include System Administrator and writable site access.
- `bun run typecheck` passed.
- `git diff --check` passed.
- `codegraph sync` and `codegraph affected apps/web/src/pages/messages.tsx apps/api/test/support/evidence-browser-runtime.ts` completed.
- `node --import tsx scripts/vmms-local-journey-runner.mjs --interactive --no-open --seed-hr-examples` started a fresh local disposable workspace. Authenticated Head GET of staff messages returned `canSend: true`, inbox count 0. Browser compose/send journey remains unverified in this increment. Existing workspace was preserved.

### Head finance totals and narrow navigation
The owner requested automatic Head access to site finance totals. Local migration 386 adds a guarded aggregate-only projection for the active site Head. It does not assign financial grants or authorize invoice details or financial commands. The production migration ledger is unchanged. The local interactive runner supports `--reuse-accounts=<local synthetic accounts.json>` to retain test passwords across fresh disposable workspaces.

Verification
- `node --import tsx scripts/vmms-local-journey-runner.mjs --billing` passed against disposable PostgreSQL, including Head totals, raw invoice denial and cross-site denial.
- `bun run typecheck`, `node --import tsx --test apps/api/test/migration-plan.test.ts` and `git diff --check` passed.
- `codegraph sync` and `codegraph affected apps/web/src/styles.css apps/api/src/vehicle-finance-report.ts` completed.
- `VMMS_LOCAL_ORIGIN=http://127.0.0.1:55041 VMMS_TEST_ACCOUNTS_FILE=<temporary synthetic accounts.json> node scripts/sidebar-responsive-browser.mjs --run` passed at 320, 375, 595, 638, 850, 900, 931 and 1280 pixels in Chrome.
- Fresh workspace Head report returned HTTP 200 with no posted finance records. Reused the prior synthetic password. No production changes were made.

### Glass navigation buttons
Applied translucent gradients, borders and focus/active styling to workspace navigation buttons, with reduced-transparency and forced-colour fallbacks. The expanded mobile menu remains inside a bounded scrolling area.
- `VMMS_LOCAL_ORIGIN=http://127.0.0.1:55041 VMMS_TEST_ACCOUNTS_FILE=<temporary synthetic accounts.json> node scripts/sidebar-responsive-browser.mjs --run` passed at 320, 375, 595, 638, 850, 900, 931 and 1280 pixels, including vertical containment.
- `bun run typecheck`, `git diff --check` and `codegraph sync` passed. Visually inspected a 580px Chrome screenshot.

### Compact navigation overflow correction
The compact viewport rule used a layered important overflow declaration that overrode the later scrolling rule. Updated the owning rule to scroll vertically and stack links. Chrome inspection at 464px with More sections open confirmed computed overflow `hidden auto`, a 480px navigation viewport and 832px of scrollable content. The page below remained unobstructed.
- `VMMS_LOCAL_ORIGIN=http://127.0.0.1:55041 VMMS_TEST_ACCOUNTS_FILE=<temporary synthetic accounts.json> node scripts/sidebar-responsive-browser.mjs --run` passed at 280, 320, 375, 464, 580, 595, 638, 850, 900, 931 and 1280 pixels. The check now verifies scrollability and access to the last link.
- `bun run typecheck`, `git diff --check` and `codegraph sync` passed.

### Head management review
See [Head management access review](../verification/head-management-access-review-2026-12-27.md) for the read-only attendance scope, management shortcuts, browser and PostgreSQL results, and remaining limits. A fresh local workspace is available at `http://127.0.0.1:56173` with the previous synthetic passwords. Production was not changed.

### Finance / Billing workspace review, 27 December 2026

The local review adds Finance / Billing overview navigation, a grant-controlled billing workspace and synthetic GHS invoice, payment, receipt and PDF examples. The workspace uses existing financial commands and row policies. Local migration 388 extends the sensitive-read audit action constraint. PostgreSQL billing verification, typechecks, navigation tests and a 390px Chrome journey passed. The browser journey did not submit financial actions. See [the verification report](../verification/finance-billing-workspace-review-2026-12-27.md). Production migration and operational Finance acceptance remain pending. Changes remain uncommitted for review.

### Billing record details and action placement

Moved financial actions above the billing lists. Added linked, branded detail pages for invoices, charges, payments, allocations and receipts with existing row-level access checks and PDF links where permitted. PostgreSQL, typecheck and responsive Chrome navigation checks passed. See the [finance review](../verification/finance-billing-workspace-review-2026-12-27.md). The updated disposable workspace is on port 57816. Changes remain uncommitted for review.

### Billing detail compatibility follow-up

Corrected the old local workspace failure caused by a frontend/API version mismatch. The frontend uses the existing authorised workspace projection for summary details when the older API lacks detail routes. Chrome checks passed on both the earlier workspace and the updated API. Full detail and PDF links require the updated API. See the [finance review](../verification/finance-billing-workspace-review-2026-12-27.md).

### Financial document presentation

Financial document review now displays readable summaries and approved-currency amounts, with internal identifiers omitted from the review text. Document preparation accepts currency amounts. Synthetic Chrome presentation and billing regression journeys passed on port 57816. See the [finance review](../verification/finance-billing-workspace-review-2026-12-27.md). Production acceptance remains pending and changes are uncommitted.

### Currency selector and shared presentation

Billing forms now select currency for policies, charges and verified payments, defaulting to GHS. Chrome verified the selector without submitting a financial action. Shared presentation improvements cover saved responses, payroll reviews and partner claims. Full role-by-role presentation acceptance remains pending. See the [finance review](../verification/finance-billing-workspace-review-2026-12-27.md).

### After-sales reference adoption

Added linked work-order billing summaries, payer statements with print and CSV, restricted receivables drill-downs, estimate currency selection and related-visit warnings. See [implementation and verification](../verification/after-sales-adoption-2026-12-27.md). Separate Accounts estimate approval and banking evidence rules remain subject to Finance authority and policy. Production and operational acceptance remain pending. Changes are uncommitted.

### Approval progression review candidate

The isolated candidate adds signed G2 dispatch, G3 completion, G4 release and a separate post-release inspection before G5. Synthetic PostgreSQL/Chromium and ClamAV checks passed. See [the review](../verification/approval-progression-review-2026-12-28.md) for exact commands, limitations and outstanding owner decisions. Production remains unapproved.

## Production readiness follow-up

See [production readiness](../verification/production-readiness-2026-12-28.md)
for the phase acceptance boundary, read-only Vercel preflight and proposed
migration 397. The current production runtime can write the migration ledger;
the candidate removes that privilege and checks the exact schema at startup.
Production remains unchanged and cutover awaits the listed reviews and
operational evidence. The after-sales comparison also records the related-job
intake improvement.

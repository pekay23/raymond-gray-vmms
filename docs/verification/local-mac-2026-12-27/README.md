# Local Mac verification — 27 December 2026

## Synthetic browser and concurrency follow-up

The local runner provisions a fresh PostgreSQL container and restricted runtime role. It uses synthetic staff accounts and no external identity or finance service. Run `node --import tsx scripts/vmms-local-journey-runner.mjs --interactive` to open Chrome with two synthetic intake jobs. The runner prints the location of a private temporary credentials file. Ctrl+C closes the workspace and removes its database and credentials. These accounts have the fixture's limited grants. They do not represent approved operational authority.

`node --import tsx scripts/vmms-local-journey-runner.mjs --billing` passed against PostgreSQL 17. The billing fixture now races two G5 handovers against a safety hold on the same version and asserts one commit and stale rejection of the other commands. It also races refund verification replay and checks exactly one posting, credit, receipt and audit event. The fixture models a historical technical release against a draft synthetic policy. It does not prove the technical sign-off workflow or approve any real policy.

`node --import tsx scripts/vmms-local-journey-runner.mjs` passed intake, queue pagination, evidence recovery and vehicle learning in local Chrome. Work-plan and Finance configuration failed. The Finance page is intentionally outside the workshop pilot. The work-plan proof timed out on an expected instruction blocker. The initial payroll run lacked a Vite server. `node --import tsx scripts/vmms-local-journey-runner.mjs --check=greenfield-payroll-browser` passed with Vite running and intercepted synthetic API responses.

P05–P08 and P09 remain open for their outstanding acceptance and owner decisions. The race does not establish every ordering or a simultaneous refund proposal against G5. Staff UAT, real technical and financial approvals, and production acceptance remain outstanding.

## Scope and source

All results below are local automated evidence. No staff UAT, live identity provider, production acceptance, database migration, deployment, DNS change or notification was performed.

Implementation: `/tmp/raymond-gray-vmms-p05`, branch `codex/vmms-p06-p07`, HEAD `4480f9f8edd92f288d6e09cbb1dd5999c63ba0ff`. The working tree contains the fixes listed below; no commit was created. The main checkout at `404dd9b` contains unrelated work and was not the implementation tested. Other worktrees were preserved. The final release check ran on a source copy with the same candidate fingerprint: `5ebf82672b8f7175f7f95622cbf2ce7940a5bc74c9490ef59bbf7bd48494df24`. No source changed during that check. See [release results](release-checks/results.json) for individual source hashes, commands, exit codes and log paths. The archived paths under `release-checks/` correspond to `docs/verification/checks/` in those results.

Mac arm64, macOS 27.3.1, Docker Desktop context `desktop-linux`, Docker 29.10.2, Node 26.15.1, Bun 1.5, Chrome 159.0.8154.113. Docker was accessible from the execution environment without changing socket permissions. Disposable PostgreSQL 17.12 containers used an owner for migrations and restricted `vmms_runtime` / `vmms_cf_runtime` roles for application checks. Containers were uniquely named and removed by their runners. Local S3Mock and ClamAV were used for evidence checks. Local Workerd used dry-run bundles and isolated PostgreSQL, with synthetic identity. Browser proofs used Chromium, synthetic responses or local services as specified; native zoom and axe checks do not replace staff or physical-device testing.

## Phase evidence

Status describes the complete phase acceptance, not just the automated checks.

| Phase | Status | Evidence and remaining work |
| --- | --- | --- |
| P01 | Partial | Local Workerd API/web binding, ingress, health, synthetic MFA and site denial passed. Live routing, provider login and production rollback acceptance not exercised. |
| P02 | Verified locally | Fresh 176 migrations, 171→176 upgrade, logical restore before/after, canonical rollback, concurrent migrators, forced RLS, restricted grants and scoped locks passed. A post-upgrade write needs reconciliation after rollback. See [database proof](p02-postgres-retry.log). |
| P03 | Partial | Restricted 172→176 migration and synthetic browser/API role isolation passed. Live shared Auth and staff activation remain unverified. See [migration proof](p03-postgres.log) and [browser commands](browser-results.json). |
| P04 | Partial | Route, intake, zoom and responsive proofs passed, including real local intake response-loss retry. Guided staff and physical camera acceptance remain open. |
| P05 | Partial | Qualification, scoped authority, HV and hold checks passed in automated suites; real local storage/scanning and evidence browser proof passed. Approved technical procedures, equipment and operational acceptance remain open. |
| P06 | Partial | Exact tariff calculations, version/snapshot and duplicate UUID evidence checks passed; PostgreSQL legacy duplicate approval denied. Authoritative billing source integration and Finance policy, tax and limit decisions remain open. |
| P07 | Partial | Signed direct intake, concurrent retry, conflict, scoped tracking and separately granted pricing passed on PostgreSQL; real browser retry passed. Historical import/reconciliation automated checks passed; external source and owner activation remain open. |
| P08 | Partial | Scoped assignment, partner isolation, independent review, hold and stale-version automated checks passed. Queue pagination, learning and checklist browser proofs passed; extended work-plan browser proof stopped at a missing expected blocker message. Full staff workflow acceptance remains open. |
| P09 | Partial | Focused G5 checks passed lock ordering, net settlement, pending/unmatched refunds, duplicate handover and hold denial; the restricted PostgreSQL billing workflow passed. The implementation serializes G5 with finance-period advisory and work-order row locks and has a unique handover constraint. A real concurrent end-to-end race fixture remains unproven because it would require constructing approved technical-release, invoice, payment, refund, grant and command-receipt authorities. |
| P10 | Partial | Scoped role/grant and staff lifecycle automated checks passed. Additional staff-account and workforce browser proofs timed out; real staff offboarding acceptance remains open. |
| P11 | Partial | Payroll PostgreSQL reconciliation and calculation/validation tests passed with draft caps. Finance configuration browser proof timed out; policy activation and posting acceptance remain open. |
| P12 | Partial | Scoped EV signed report and assessment automated tests passed. External signature trust, actual insurer sharing/revocation and separately approved billing acceptance remain open. |
| P13 | Blocked for acceptance | Full local release verification passed; Chromium responsive, axe and zoom proofs passed. Additional browser failures and staff UAT, physical device and owner sign-off remain open. |

## Commands and outcomes

The final `npm run verify` and `npm run verify:release-evidence` both passed. The 16 individual commands and exit codes are in [release-checks/results.json](release-checks/results.json); their logs are in that folder. The release suite includes typecheck, build, traceability, API/web tests, local PostgreSQL integration, real evidence services, and browser checks. A first bare `npm test` lacked disposable database settings and failed its database setup; the subsequent restricted PostgreSQL run passed. An existing test is skipped without its explicit disposable database configuration.

Additional exact commands and exit codes are in [database retries](db-retry-results.json), [billing](billing-results.json), [browser](browser-results.json), [services](services-results.json), [Workerd](workerd-results.json) and [intake layout](intake-layout-results.json). [Initial database results](db-results.json) include two failures superseded by the successful retries. [Project checks](results.json) include docs, phase index, migration, typecheck, build and diff checks. `docker version`, `docker info`, `docker context show`, Git status/worktree/log inspection, local CodeGraph exploration/sync/affected and local Graphify query were performed. No production connection was used.

Additional browser results: [real browser](real-browser-retry-results.json), [work-plan](workplan-complete-results.json), [remaining browser](remaining-browser-results.json), [finance opt-in](finance-browser-results.json). The work-plan journey passed planning, response-loss, native zoom and PDF checks before timing out on the expected instruction-package blocker. Sales and workforce timed out waiting for navigation entries; messages, staff account and finance configuration timed out on expected headings or text. Head overview also failed a viewport check; a diagnostic rerun encountered an unavailable API. These are unresolved browser proofs, not acceptance passes. The initial finance invocation without `--run` was a no-op; the explicit opt-in failed. Synthetic checklist review/preparation and payroll browser checks passed. Some standalone browser proofs use synthetic API responses rather than a complete live workflow.

The focused G5 result is recorded in [p09-focused-g5.log](p09-focused-g5.log). No new race test was added: the available test contracts do not provide the approved technical, financial and command authority records needed for an honest end-to-end concurrent fixture, and inventing those approvals would violate the verification boundary.

## Working changes

- `apps/web/src/pages/intake.tsx`, `apps/web/src/drafts.ts`, `apps/web/src/drafts.test.ts`: retain the submitted body and idempotency key for a lost intake response, and regression test draft recovery.
- `apps/api/test/vehicle-billing-postgres.test.ts`: reject approval of legacy duplicate evidence.
- `apps/api/test/vehicle-services-booking-persistence.integration.ts`: reconcile test expectations with server generated references; preserve the pre-existing working changes.
- `scripts/vmms-p02-database-proof.mjs`: update migration expectations and cleanup handling.
- `scripts/service-requests-real-browser.mjs`, `scripts/work-plan-browser.mjs`: exercise response-loss recovery and handle current layout navigation in proofs.

All changes are uncommitted for review. No phase or live requirement was closed. Review Finance source authority and policy decisions first, then prove G5 races on PostgreSQL and resolve remaining browser proofs. Arrange staff UAT and physical camera checks before requesting release approval.

# Approval progression review

This is a local synthetic verification of the candidate based on c27e581, stacked on the evidence review and the released 68848ca baseline. It does not establish production acceptance.

## Changes

- Separate scope review, price review and signed dispatch bind the exact payer response, applicable controlled policy, current assignments, grants and qualifications. Changes invalidate dispatch.
- Assigned workers record evidence and a current declaration. The assigned Supervisor signs completion. The assigned Team Lead records release and the collection-zone reference. Required independent inspection precedes release.
- A separate controlled post-release inspection list and independent, authorised Head or checker decision are required before commercial handover. G5 still requires its own authority, issued invoice, reconciled balance and no open holds.
- High-voltage dispatch remains blocked pending an approved, implemented permit workflow. No live procedures, grants, qualifications, financial rules or credentials were created.
- The after-sales comparison remains in [the existing review](after-sales-finance-workshop-comparison-2026-12-27.md). Linked records and financial presentation were adopted previously; showroom ownership, rates and guarantees were not inferred.

## Local evidence

- `bun run typecheck` and `bun run build` passed. The build reports a large web chunk warning.
- `bun run docs:check` and `bun run docs:test` passed.
- `node --import tsx scripts/vmms-local-journey-runner.mjs --tests` passed with disposable PostgreSQL, API 283 passed / 1 skipped and web 63 passed.
- `node --import tsx scripts/vmms-local-journey-runner.mjs --g2 --inspection --scan` passed with disposable PostgreSQL, Chromium and real local ClamAV. It exercised separate technical/price review, dispatch, worker declaration, completion, independent inspection, collection-zone release, separate Head inspection, G5 denial without inspection or invoice, CSRF and authority denial, and scanned image download.
- Repair invoice issuance now locks the work order and requires a current passing post-release inspection. The PostgreSQL billing test verifies premature issuance is denied.
- The PostgreSQL billing test exercises the G5/hold race with synthetic historical records. No real financial posting or payment was performed.
- The Cloudflare web build and API/web Wrangler production dry-runs passed without deployment.
- `bun run lint` now runs ESLint across API, web, tests and scripts and is included in CI. The configuration documents scoped exceptions for existing platform, payroll, control-character and cleanup patterns. These exceptions remain technical debt.

## Role navigation audit

- Added a disposable PostgreSQL and Chromium read-only navigation audit for all 30 synthetic accounts. `node --import tsx scripts/vmms-local-journey-runner.mjs --role-audit` passed 214 advertised landing/navigation destinations with zero observed API errors, page errors, redirects or visible access alerts.
- The audit exposed repeated denied requests from hidden navigation widgets. Navigation now uses current site-scoped permission hints before mounting protected widgets. Every destination and command retains its own server authorization. Unconfigured platform transfer review is not requested.
- The browser check does not submit every form, prove physical device behavior, or replace owner acceptance. It uses synthetic accounts and Chrome only.
- The latest disposable `--tests` run passed API 283 / 1 skipped and web 63. Typecheck, build, documentation checks and `git diff --check` passed. The G2 inspection and real scanner proof was rerun successfully after the navigation changes.

## Lint and EV request follow-up

- `node --import tsx scripts/vmms-local-journey-runner.mjs --check=service-requests-real-browser` passed with an EV assessment draft reload, save and queue read in Chromium against disposable PostgreSQL.
- Lint exposed a mismatch in EV assessment request kinds. The API read projections and browser draft schema now accept the already-supported assessment category. PostgreSQL creation/read/list and browser draft round-trip regression checks passed.
- Frozen lockfile installation, lint, typecheck, build, documentation checks, disposable `--tests` (API 283 passed / 1 skipped, web 64 passed) and `--g2 --inspection --scan` passed. No production changes were made.

## Remaining acceptance

Production deployment is not ready. The operator must review migrations and deployment compatibility, and the responsible owners must provide effective vehicle-specific instructions, separate post-release lists, inspection rules, qualified staff and signed action grants. High-voltage permits and exact task-specific HSE coverage remain open. Finance must approve its actual configuration and authority. Invoice ordering for service types outside the repair workflow needs separate acceptance. Full role-by-role live UAT, device checks, hosted Auth/evidence and production smoke checks remain unverified. No phase is marked complete by this review.


## Hosted candidate verification

The [verification-only run](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52331899935) passed on `041be908ba2c23f32a9b619c42ae72e1ac9c449b`. It ran frozen installation, generated assets, lint, typecheck, build, documentation checks, restricted PostgreSQL suites, G2/inspection and real ClamAV, all-role Chromium navigation and EV request recovery. The hosted suites reported API 283 passed / 1 skipped, web 64 passed, and 30 synthetic accounts / 214 destinations. An earlier run failed because generated web assets were missing in a clean checkout; the workflow now generates them before checking.

This workflow has read-only repository permissions and no deployment steps. The successful run is evidence for the candidate, not permission to release or proof of live staff acceptance. The general CI workflow is manually disabled in GitHub. Production release requires a separately reviewed, exact-SHA workflow and operational approvals.

## Restricted Worker upgrade rehearsal

`node --import tsx scripts/vmms-local-journey-runner.mjs --upgrade-proof` passed on disposable PostgreSQL. It applies the released migrations through 392, reproduces the existing runtime-to-Worker privilege copy with a read-only migration ledger, then applies 393–395. It checks forced row security, append-only decision table privileges and execution rights for the new gates and navigation functions under the restricted Worker role. The baseline grants are synthetic and must be compared with the real installation by the operator. This is not a production migration or a rollback proof.

The [final hosted run](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52333518516) passed for `c8cdf51a0e22da6c3e1c8c19c35d3a51cd1035ca`. The upgrade rehearsal was added after that run and is included in the next verification-only run.

## Production observation

A read-only public check returned HTTP 200 for the portal and JSON health through the portal, and HTTP 302 to the shared Auth host for OIDC start. Direct API health returned HTTP 403; a subsequent portal health request also returned 403. This does not establish authenticated production journeys or the candidate's deployment. No protection settings were changed.

## Additive release bridge rehearsal

`node --import tsx scripts/vmms-local-journey-runner.mjs --upgrade-proof` passed.
The generated bridge uses the exact released source at `68848ca5ac80f492ad29b7bbf9eb04eb7de5f95a` and preserves its ACL checks while allowing only the exact ledger prefix from 392 through 395. The disposable PostgreSQL test executes the generated bridge gate at each migration boundary and rejects a substituted ledger entry. The test substitutes only the disposable database name in the gate. A Wrangler production-config dry run of the generated bridge also passed. No Worker was uploaded or activated. The existing tagged parts release workflow remains pinned to its original candidate and is unsuitable for this candidate.

## HV guidance and post-release holds

The UK HSE's [electric and hybrid vehicle guidance](https://www.hse.gov.uk/MVR/topics/electric-hybrid.htm) identifies potentially fatal hazards and the need for additional skills and training. Its [safe working practices](https://www.hse.gov.uk/pubns/priced/hsg85.pdf) distinguish general safety principles from equipment- and task-specific procedures. These are reference materials for a competent local review, and do not approve a Raymond Gray vehicle-specific procedure or individual staff authority.

The [qualification review draft](../decisions/hv-qualification-review-draft-2026-12-28.md)
sets out the framework approved by the owner on 2026-12-28 and the remaining site-specific decisions.
No HV authorisation or qualifications have been created or bypassed.

A separate post-release hazard command now records the hold against the
technical release in the audited event. Ordinary hold creation rejects released
orders, and ordinary hold resolution cannot clear a post-release hazard.
The hazard remains open and blocks passing inspection and handover. A separately
approved post-release resolution and rework policy is still required.

Disposable PostgreSQL tests passed for reporting, replay, release linkage and
the hold/handover race. The Chromium G2 journey reported a hazard through the
staff form and verified that a subsequent passing inspection was denied.
`bun run lint`, `bun run typecheck` and the full disposable `--tests`
suite passed (API 283 passed / 1 skipped, web 64 passed). No real authority was
created.


## HV responsibility nominations

The owner approved the review framework and requested configurable staff assignments.
The site Head or System Administrator can nominate and withdraw an assessor,
permit issuer, independent reviewer or supervisor. Each revision retains the
named staff member, scope, reason, actor and time. These nominations do not issue
technical grants, certify competence or permit HV work.

- `node --import tsx scripts/vmms-local-journey-runner.mjs --check=hv-responsibilities-browser` passed against disposable PostgreSQL and Chromium, including staff denial, nomination and withdrawal.
- `node --import tsx scripts/vmms-local-journey-runner.mjs --upgrade-proof` passed through migration 396 with restricted Worker privileges and corrupted-ledger denial.
- `node --import tsx scripts/vmms-local-journey-runner.mjs --tests` passed with 284 API tests, one skipped and 64 web tests. The final standalone web suite passed 65 after the navigation assertion was added. PostgreSQL coverage includes idempotent replay, stale versions, unavailable staff, immutable history and absence of technical grants.
- The `--role-audit` navigation check passed for 30 synthetic accounts and 217 destinations with no failures.
- `bun run lint`, `bun run typecheck`, `bun run build`, `bun run docs:check` and `bun run docs:test` passed. No live staff or permit records were created.

Vehicle-specific instructions, named competence and permit authority, expiry,
supervision and independent-review separation require competent approval and
separate implementation and acceptance before HV dispatch can be enabled.

## Approval discovery and Vercel rollback rehearsal

The Today view now lists pending technical, price and dispatch decisions for
staff with the corresponding current site grant and work-order access.
Technical and price independence rules filter out the preparer and payer
response recorder. The list is a discovery aid. The command still checks
current qualifications, policy, evidence and authority. Changes to the scope
or version remove the item until the appropriate review is prepared again.
No new grant, notification recipient or approval is created.

The synthetic G2 Chromium journey opens each decision from Today and checks
the no-grant and other-site denial paths. The work-order view now describes
the actual Supervisor, Team Lead and independent inspection sequence.

The upgrade proof also loads the released Vercel API from the exact
`68848ca5ac80f492ad29b7bbf9eb04eb7de5f95a` archive. On disposable PostgreSQL
it checks synthetic sign-in, retained sessions, scoped queue reads and
cross-site denial at each ledger boundary 392–397. The candidate schema guard
rejects every intermediate state and accepts the final state. This is a
local API compatibility rehearsal. Hosted OIDC, Vercel routing, production
backup/restore and actual rollback deployment remain unverified.

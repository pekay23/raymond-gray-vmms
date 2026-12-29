# Production workflow release verification

## Scope

This release integrates the reviewed G2 decision screens, technical-policy management, HV responsibility nominations, role-scoped navigation and readable site addresses. Existing server-side action grants, qualification, assignment, evidence, independent review, version checks and audit requirements remain in force. A nomination does not grant qualification or approval authority.

The after-sales comparison remains in [the workshop and finance review](after-sales-finance-workshop-comparison-2026-12-27.md). The job-linked billing summary, currency-separated statements, open-job links and controlled work records are retained. Showroom ownership, reference tax rates, payment instructions and unapproved financial limits are excluded.

## Verification

- `bun run lint`, `bun run typecheck`, `bun run test` and `bun run build` passed in the isolated release checkout.
- Synthetic PostgreSQL and Chrome G2 proof: `node --import tsx scripts/g2-browser-proof.mjs --run --inspection` passed technical review, independent price review, dispatch with accepted synthetic evidence, scoped denial, and readable intake navigation.
- Synthetic PostgreSQL and Chrome HV responsibility proof: `node --import tsx scripts/hv-responsibilities-browser.mjs --run` passed nomination, withdrawal and denial.
- Cloudflare API and web dry-run builds passed. Restricted PostgreSQL 17 and actual Workerd proof checked the exact 192-entry ledger, ingress, health, anonymous sessions, evidence-disabled behavior, ACL drift, altered ledger denial, MFA and tenant isolation using `node scripts/vmms-cf-ledger-recovery-proof.mjs` with disposable fixtures.
- Readable site links retain legacy ID resolution and disambiguate duplicate names without displaying a UUID. The intake heading appears once.
- `node --import tsx scripts/role-workspace-browser-proof.mjs --run` passed with 30 synthetic accounts and 217 pages at 390 pixels, including cross-tenant denial and overflow checks. This checks navigation and page rendering, with separate workflow proofs for mutations.

## Operational limits

Production evidence storage and scanning remain disabled. New controlled policy drafts and dispatch requiring accepted evidence cannot be completed until the separately authorized evidence service and controlled source records are available. High-voltage dispatch remains blocked pending an approved permit workflow. Model-specific procedures, current named qualifications and grants, independent inspection, financial authority and verified payment remain subject to the existing policy. No production records, grants, finance settings or migration ledger were changed for this release.

Automated proof does not close staff UAT, physical-device or camera/GPS acceptance, live identity-provider acceptance, or operational sign-off. Preserve these as separate outstanding gates.

## Approval navigation follow-up

The G2 queue links directly to the technical review or authorization section. Opening a Supervisor's link expands the containing panel. The work order shows recorded, next and waiting decisions for the current payer-approved scope. High-voltage dispatch remains disabled pending an approved permit workflow.

The synthetic PostgreSQL/Chromium G2 proof passed technical review, independent price review, dispatch, the expanded Supervisor panel and denial paths. Web tests, lint, typechecks and the Cloudflare build and dry-run passed. No authority or policy changed.

## Evidence privacy follow-up

Readable site navigation remains in the released web application. Legacy UUID links redirect to the authenticated site's readable address. Database and API identifiers remain unchanged.

A real scanner/browser run found that an unlinked work-order upload could be visible to another authorized work-order reader. The API now restricts unlinked metadata to the creator and requires a durable scoped work-order link for download. The browser proof also had two stale success-message selectors, now updated. The missing local ClamAV helper was restored for opt-in synthetic tests.

- `bun run lint`, `bun run typecheck`, `bun run build`, `bun run docs:test`, and `python3 scripts/build-phase-acceptance-index.py --check` passed.
- `bun run test` on disposable PostgreSQL passed 291 API tests and 70 web tests. One optional real-storage test was skipped in the suite.
- `node --import tsx scripts/evidence-browser-recovery.mjs --run --real-services` passed seven checks against disposable PostgreSQL, S3Mock and ClamAV, including peer denial, linked download and hash, interruption, delayed/rejected scans and stale attachment.
- `node --import tsx scripts/g2-browser-proof.mjs --run --inspection --scan` passed with real synthetic ClamAV scanning. The role browser proof passed 30 synthetic accounts and 217 pages.
- The production API Wrangler dry run and `node scripts/vmms-cf-ledger-recovery-proof.mjs` passed using an isolated Workerd/PostgreSQL fixture with 192 migrations and restricted runtime permissions.
- Production evidence remains disabled. No migrations, grants, live evidence or policy changes were made. Physical staff acceptance and operational approvals remain outstanding.

## Dispatch readiness guidance

The G2 authorization panel now marks dispatch blocked when the approved requirements are unavailable, the scope requires the unimplemented HV permit workflow, or accepted evidence is missing. It directs staff to the permissible next action and hides the dispatch form until these prerequisites exist. Server-side checks remain unchanged.

`bun run lint`, `bun run typecheck`, and the web suite passed. The synthetic G2 browser proof with real ClamAV also checked the blocked presentation using a browser-only HV response projection, then completed the normal authorized dispatch. This does not establish an HV permit or production evidence service.

## Candidate-bound verification

The local release runner now fingerprints the requirements, decisions, delivery plans, source specifications and discovery material alongside application code and build configuration. It includes lint, records SHA-256 for each sanitized check log, and rejects changed or missing logs. The check also rejects a stale candidate fingerprint.

On the isolated candidate, `npm run verify` passed all 17 checks using disposable PostgreSQL, local Chromium and synthetic S3Mock/ClamAV. `npm run verify:release-evidence` validated the recorded fingerprint and log digests. The responsive check now measures the clickable audience labels and verifies both radio selections. Native zoom checks passed at 200% and 400%.

These are local candidate checks. The hashes establish consistency, not independent attestation or staff acceptance. Production identity, infrastructure and operational approvals remain separate.

## EV report download verification

The scoped PostgreSQL integration journey now checks both assessment and post-repair PDF and signature endpoints for cross-site denial and private, non-cacheable responses. It also checks the post-repair PDF digest, public-key fingerprint and signature rejection after byte modification. The separate stored-artifact test checks rejection of altered bytes, signatures and key fingerprints.

The complete `npm run verify` passed against disposable local services, followed by `npm run verify:release-evidence`. This adds test evidence only. It does not establish an external insurer's trust in a signing key, authorize live sharing or change production behavior.

## Direct pricing PostgreSQL proof

`npm run verify:direct-pricing-postgres` starts an empty disposable loopback PostgreSQL cluster using `initdb` and `pg_ctl` from PATH or `VMMS_PG_BIN`. It applies all 192 migrations, exercises the registered HTTP routes under a restricted runtime role, then removes the cluster. The proof passed 1/1 on PostgreSQL 17. It covers route signatures, distinct pricing grants, site isolation, unpublished rates and approved public rates. No live tariff or grant was created. This verifies P07-DIRECT-PRICING only.

## Required pricing check and live entry points

The release runner now requires the isolated direct-pricing PostgreSQL proof. CI installs pinned PostgreSQL 17 binaries for this check. The Cloudflare proxy proof also accepts the CI-provided local database environment when no root environment file exists, retaining its loopback and restricted-role checks.

The complete local verification passed all 18 checks without a root environment file. Read-only live probes returned HTTP 200 for the web root, health and anonymous session, and HTTP 302 from the staff sign-in start route to `auth.raymond-gray.org`. This verifies the entry points, not an authenticated staff journey. No production records or identity settings changed.

## Hosted verification recovery

The first hosted runs exposed a connection-string scheme mismatch and missing generated image derivatives in a fresh checkout. The workflow now uses the required PostgreSQL scheme. Approved brand and workshop derivatives and their manifest are versioned, and verification prepares assets before taking its candidate snapshot. A clean Git archive of the staged tree produced no fingerprint changes during asset generation. Hosted verification remains pending for the corrected commit.

## Public production browser entry

`npm run verify:production-entry` passed against the live Cloudflare web origin in Chrome at 390px and 1280px. Both views rendered without page errors, failed same-origin responses or horizontal overflow. Clicking the sign-in button returned a 302 to the shared Auth origin with the expected VMMS callback. The browser intercepted the provider page, so no staff credentials or authenticated session were used. The health endpoint returned ready. This opt-in live check does not replace staff-role or physical-device acceptance.

## Required role workspace browser proof

The release verifier now runs `npm run verify:role-workspaces` against an isolated PostgreSQL workspace. The check passed for 30 synthetic accounts and 217 visible pages at 390px, with cross-tenant denial, no page errors, no UUID-based site links and no horizontal overflow. The full local verifier passed 19 checks. This checks page access and rendering, while mutation workflows and real staff acceptance remain separate.

## Required approval and HV browser proofs

The release verifier now requires the isolated G2–G4 Chromium journey with real synthetic ClamAV scanning and authenticated download, and the scoped HV responsibility nomination/withdrawal browser proof. Both passed in the complete local run of 21 checks. These tests exercise denial and independent inspection paths. They do not create live qualifications, permits or financial approvals, and do not establish staff acceptance.

## Service request and work-plan journeys

The 22-check local release verifier now includes the real API/PostgreSQL service-request browser journey, including response-loss retry, contact history, responsive layout and accessibility. The separate work-plan browser journey passed in UI-only mode, covering scoped assignments, task evidence, declarations, handover and hold handling. Its assertions were updated to the existing waiting-state contract and readable site routes. PDF text extraction and pagination were skipped in that separate run. These synthetic checks do not establish live staff acceptance or authorize technical work.

## Hosted approval and service journey verification

Commit `64b2fac64bc7129fb074ba05174b17c3dca40bc9` passed the 22-check hosted verification in [run 52416301831](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52416301831). The separate Sales/PDI browser script still expects the deferred Sales module to open. The current workshop pilot explicitly excludes that module in the web navigation and rejects its mutation routes on the server. Its full Sales/PDI journey is therefore unverified and remains outside pilot scope. Do not enable it to satisfy the old script. Production health returned ready. No production data or authority was changed in these proofs.

## Restricted PostgreSQL commercial and payroll proofs

The release verifier now requires `npm run verify:finance-postgres`. It checks the loopback-only test environment and restricted runtime identity before running the billing, technical closeout and payroll PostgreSQL tests. It rejects skipped or missing proofs. Five tests passed with zero skips. Billing exercises current release and inspection, exact net settlement, competing handovers and a concurrent hold. Payroll exercises source reconciliation, independent approval, exact amounts and concurrent posting replay. This evidence uses disposable synthetic databases and does not activate Finance policy or payroll in production.

The same restricted PostgreSQL billing fixture now verifies employee self-profile access, denial of another employee's profile at the API and RLS layers, and denial after site membership revocation. This verifies P10-HR-SELF-ACCESS only. Employment lifecycle and staff acceptance remain separate.

The PostgreSQL foundation suite also exercises two simultaneous partner-claim submissions for one reservation. Exactly one commits and the other returns `RESERVATION_ALREADY_CLAIMED`, with one stored claim. The full foundation suite passed 109/109. This verifies the scoped P08 gate-guidance and claim-conflict task only.

## Cloudflare private evidence store candidate

The Cloudflare R2 adapter now has a local Workerd proof for fixed-length quarantine writes, conditional overwrite denial, exact object-key boundaries, promotion, retry, deletion and byte preservation. The adapter is not connected to the production Worker. Production evidence remains disabled. A reviewed scanner integration, private bucket and restricted worker identity, retention and recovery controls, and approved operational ownership are still required before activation. No Cloudflare resources were created.

## Private scanner binding proof

The candidate now includes a bounded private ClamAV handler and a fail-closed service-binding client. Real local ClamAV passed clean and EICAR hash checks, oversized input, malformed verdict and timeout checks. Local Workerd passed R2 quarantine, private scanner binding, hash verification and promotion using a synthetic scanner service. The private transport and hosted scanner remain unconfigured. Production evidence stays disabled.

## Integrated local evidence worker and production source reconciliation

Commit `cc4d37ecba668a9cdd4302131bb2272c324f2816` passed all 27 local
verification checks and [hosted verification](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52432547437).
The new `npm run verify:cloudflare-evidence-worker-integration` gate runs the
scheduled worker in local Workerd with disposable PostgreSQL, R2 emulation and
a synthetic private scanner binding. It checks clean byte preservation,
infected rejection without promotion and direct table denial. The separate
real ClamAV gate covers the scanner protocol. The Worker build is a dry run
with no bindings. Neither test provisions hosted resources.

Read-only Cloudflare deployment metadata showed the API at version
`21720655-65e1-42ed-ab2a-7f5931aba50f` annotated `08cb7b2` and the web at
version `3f52f55e-46c1-4b16-842b-2ab8941828ca` annotated `04f4511`,
both at 100%. The following source comparisons returned no differences.

- `git diff --name-status 04f4511..HEAD -- apps/web/src apps/web/public apps/web/package.json apps/web/wrangler.production.jsonc`
- `git diff --name-status 08cb7b2..HEAD -- apps/api/src/cloudflare-production-candidate.ts apps/api/src/routes.ts apps/api/src/identity.ts apps/api/wrangler.production.jsonc`

The remaining API source changes add inactive evidence candidates and narrow a
type. Production health returned HTTP 200 with `ready`. The signed-in browser
showed the readable workspace address and a single intake heading. Production
evidence is still disabled. Private hosted scanner and bucket bindings,
restricted worker identity, retention and measured recovery, qualified staff
authority and physical staff acceptance remain open. No production resources,
grants, schedules or data were changed during this verification.

## Billing evidence scope release

Commit `997fb5dd18e8f27ae00deab7082464c781e0ea71` requires accepted source
and payer evidence to target the same work order when proposing and approving
a charge. Only work-order, vehicle-owner-approval and diagnostic evidence
purposes are eligible. Independent approval and distinct evidence checks remain
in force. Existing records are unchanged. Legacy proposals with mismatched
evidence are denied at approval.

The restricted PostgreSQL proof, lint, typecheck, all 27 local checks and
[hosted CI](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52435338882)
passed. The production API Wrangler dry run passed. The existing Cloudflare
API Worker was deployed as version `53ca94e9-da35-48ba-ac0a-7549b0eb4d57`.
The web origin and proxied health returned HTTP 200, the session endpoint
returned an unauthenticated response, and direct API access returned the
expected verified-ingress denial. No migrations, grants, financial records or
evidence activation changed.

## EV sharing revocation review candidate · 2026-12-29

The local candidate records revocation of a specific disclosure using the
existing current EV sharing grant, accepted case evidence, expected case
version, idempotency receipt, audit event and outbox transaction. The original
share remains immutable. New supersession notices exclude revoked shares.
The staff view shows recorded and revoked shares and supports selecting a share
by recipient and revision. Revocation cannot retrieve an externally delivered
copy. There is no insurer recipient authentication or delivery endpoint in this
candidate, so recipient access revocation and external trust remain unverified.

Disposable PostgreSQL proof
`node --import tsx --test --test-name-pattern="EV assessment issues an independently reviewed signed report" apps/api/test/foundation.test.ts`
passed, including replay, duplicate and cross-site denial, preserved history,
audit and supersession filtering. `npm run typecheck --workspace @vmms/api`
and `npm run typecheck --workspace @vmms/web` passed. The full
`npm run verify` passed with a disposable local PostgreSQL instance, and
`npm run verify:release-evidence` matched the candidate fingerprint.

Migration 398 is local-only. The production manifest and Worker currently
require the exact ledger through 397. The follow-up bridge recognizes only the exact 397 and 398 ledgers, checks
the new table's forced RLS and restricted runtime privileges when present, and
leaves revocation unavailable before migration. A disposable PostgreSQL 17
and actual Workerd proof passed on both ledgers and denied excess UPDATE
privilege. The existing 397 Worker cannot serve the 398 ledger.

Before production, review the migration and restricted role grants, verify
backup/restore and rollback compatibility, and authorize the exact coordinated
rollout. Deploy and verify the bridge first, apply only migration 398 through
the separate migration identity, then verify health and restricted privileges.
Rollback after migration requires a bridge-compatible Worker, preserving the
append-only table and its data. Do not run the migration against the
current Worker or deploy this candidate against the old schema. No production
migration, signing trust, Finance activation, grants or data changes were made.
P12 external insurer trust, independent billing and staff acceptance remain open.

### Bridge deployment readback

The API bridge from exact source `37dad03f80cb6f33ee6e76539fda1eb35978e336`
passed [hosted verification](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52439361083).
Cloudflare API version `766ee020-6610-4f73-a0c9-d2c83aabeb31` was deployed.
The proxied health endpoint returned 200 with `ready`, session returned 200
with `authenticated:false`, the direct API returned 403 with
`VERIFIED_INGRESS_REQUIRED`, and the readable intake URL returned HTML 200.
Migration 398 was not applied. The web release and revocation feature remain
pending the coordinated schema cutover. The bridge can be rolled back to the
previous API only while the old ledger remains in place.

### Migration identity and constrained table owner

The production read-only preflight found exactly 192 migrations and only 398
pending. The existing `vmms_migrator` inherits `neon_superuser` and has
BYPASSRLS, CREATEDB and CREATEROLE. It is a privileged migration broker, not a
restricted runtime identity. It owns the referenced application tables. The
restricted Cloudflare runtime remains separate.

The revised, unapplied migration creates `vmms_ev_share_history_owner` as
NOLOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOINHERIT and NOBYPASSRLS.
It temporarily grants schema CREATE, REFERENCES and trigger EXECUTE, creates
the forced-RLS append-only table under that owner, then revokes usable
membership and temporary privileges. PostgreSQL may retain an admin-only
creator membership for the migration broker, with SET and INHERIT disabled.
The existing share uniqueness constraint is added by the migration broker.
The exact SQL checksum is recorded in the migration checksum manifest.

A PostgreSQL 17 rehearsal using a non-superuser migration broker passed
`node --import tsx scripts/vmms-ev-revocation-migration-proof.mjs`.
The Workerd bridge proof and focused EV route proof passed. Production
metadata preflight checks the broker's existing privileges and the required
grant options without reading business records. Production authorization
for this exact migration and new non-login owner remains separate. No
production schema or role changes were made by the preflight.

The proposed tagged release workflow `vmms-release-ev-398.yml` requires
successful exact-SHA candidate verification and production metadata preflight.
It uploads inactive versions, activates and checks the compatible API,
rechecks the old ledger, applies only migration 398, checks the new ledger and
restricted table owner, then activates the web version. It preserves the
compatible API if migration fails. A failed web health check restores the
previous web version. The tag is the explicit release trigger and must only be
created after the owner approves the exact migration and role creation.
`node --test scripts/vmms-release-ev-398.test.mjs` verifies the release
sequencing and API rollback with local mocks. The production metadata gate
is read-only and cannot authorize the release.

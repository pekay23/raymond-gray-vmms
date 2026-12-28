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

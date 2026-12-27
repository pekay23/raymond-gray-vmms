# P03 staff access verification

## Scope and evidence

Local synthetic verification covers the software boundary. It does not approve real staff accounts, grants, invitations or production deployment.

| Check | Evidence |
| --- | --- |
| Reviewed enrollment | `foundation.test.ts` P03 tests exercise the HTTP Auth client against a synthetic service, pending delivery, verified subject binding, Operator activation, replay and OIDC sign-in. |
| Bootstrap and recovery | The same suite uses signed RS256 tokens, denies stale MFA and wrong audience, rejects runtime and duplicate bootstrap, tests collision, unlink, explicit restore and session revocation. |
| Placement and site access | Existing P03 API tests cover manager placement, self-elevation, Operator separation, stale revisions, membership suspension and session invalidation. |
| Partner and audit | The P03 persona test checks own reservations, internal and cross-partner denial, manager read-only access, current audit grant and expired-grant denial. Existing partner claim tests check named manager isolation and independent review. |
| Financial independence | PostgreSQL payroll tests exercise self-review, self-post and independent approvals. Billing and EV assessment suites exercise separate grants and independent decisions. |
| Browser | `node scripts/vmms-p03-browser-proof.mjs` passed at 390px and 1440px for site suspension and enrollment activation, with zero axe violations. Browser responses were synthetic. |
| Database | `scripts/vmms-p02-database-proof.mjs` passed on disposable PostgreSQL 17, including 171→172→174 upgrade, fresh install, concurrent migration, restricted runtime and logical restore. |
| Worker runtime | `scripts/vmms-p01-workerd-proof.mjs` passed against actual local Workerd bundles and disposable PostgreSQL 17 with the 174-entry ledger, ingress, MFA and site denials. |
| Build | Typecheck, application build, Cloudflare web build and both Wrangler production dry runs passed. The web build reports a chunk-size warning. |

The full API suite passed 236 of 237 tests with one optional real S3/ClamAV test skipped. The web suite passed 55 tests, including P03 navigation. Real storage/scanner acceptance belongs to P05. The final targeted P03 API suite passed five tests. All fixtures were synthetic.

## Role and authority boundaries

The [staff access matrix](../architecture/staff-access-matrix.md) maps all audiences. Partner claims require named agreements; partner technicians see only their approved reservations. Insurer decisions are recorded against the relevant assessment by authorized staff. Vehicle owners and integration services use separate identity boundaries. Financial, technical, inspection, release and audit grants remain independent of role labels.

## Outstanding approvals

Production identity service configuration, real recipient verification, sender, support and retention, privileged bootstrap and recovery ownership, migration review and release approval remain with the identity and deployment owners. No production action was taken. Use the [owner runbook](../architecture/staff-identity-owner-runbook.md) after approval.

# Cloudflare production ledger recovery

The active API version 634c1988 rejects the production database after the approved additive migration from 187 to 192 entries. The branded health and session routes return VMMS_PRODUCTION_PREFLIGHT_FAILED. No DNS change or migration rollback is required.

This recovery retains the Cloudflare ingress, Auth binding, restricted database identity, exact ordered ledger and existing disabled evidence and staff-message gates. New G2 configuration and decision endpoints remain disabled in the Worker until separately reviewed. The application code uses the reviewed 1075db0 safety contracts.

## Verification

- Read-only production metadata query as vmms_cf_runtime: all 19 candidate guard predicates true, exact 192-name ledger and forced RLS/append-only privileges on the four decision tables.
- PostgreSQL 17 and actual Workerd synthetic proof: 192 migrations, restricted identity, ingress denial, health, anonymous sessions, synthetic MFA login, scoped role access, cross-site denial, disabled evidence and G2 routes, ledger and ACL drift denial.
- API and web typechecks, builds, ESLint against API and recovery proof, full PostgreSQL API suite (291 passed, 1 skipped), web suite (63 passed).
- API dry-run bundle SHA-256 5a58e7fd1a07f8fa64a0310f9c3d0b6396fedb888daa080198ae440bf0f5a117.

## Deployment and recovery

Upload the API only to raymond-gray-vmms-api with the existing production bindings and secrets preserved. Deploy the verified version and check branded health, session and OIDC start through the existing web Worker. The old version 634c1988 is incompatible with the current ledger. Reverting to it restores the previous fail-closed state, so prefer a verified forward correction if the new version fails. Do not change the database, DNS, Auth, or feature gates to recover service.

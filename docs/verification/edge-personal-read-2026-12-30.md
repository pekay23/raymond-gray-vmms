# Cloudflare personal workspace read repair

## Observation

After a successful real sign-in, the System Administrator workspace displayed Today, requests, service history, parts requests, work orders, overview, documents, vehicle learning, HV responsibilities, staff, messages, staff accounts and intake. My employment, employment and attendance, and the attendance clock displayed request failures. A read-only network status check identified HTTP 500 on the personal payroll endpoint and the partner-claims endpoint. The session was left on Today. These observations do not certify every role or action.

Read-only production metadata showed missing runtime privileges. The wider difference from the legacy runtime includes intentionally protected objects and is not a basis for copying all grants.

## Proposed repair

Migration 400 grants SELECT on ten existing forced-RLS employment/partner tables and EXECUTE on the existing payroll policy function to the restricted Cloudflare runtime. It checks the resulting privileges. It creates no business records, grants no staff authority and changes no financial policy. The bridge accepts only the exact 399 or 400 ledger and checks the added privileges after 400. The production migrator requires a separate explicit release selector and accepts only the 399/400 baseline.

## Local evidence

- Base source d090615066154afbd29ea8c44201d47b2442476b.
- `bun run typecheck` and `bun run lint` passed.
- `NODE_ENV=test MIGRATION_DATABASE_URL=<disposable-owner> DATABASE_URL=<disposable-runtime> SESSION_SECRET=<synthetic> bun run test` passed, API 294 passed and 2 skipped, web 77 passed.
- `VMMS_EDGE_DISPOSABLE=yes VMMS_EDGE_OWNER_URL=<loopback-disposable> node --import tsx scripts/vmms-edge-personal-read-proof.mjs` passed for pre-fix denial, own profile, empty statements, partner denial, cross-employee isolation and no write/bypass.
- `bunx wrangler deploy --dry-run --config apps/api/wrangler.edge-read-bridge.jsonc --outdir <temporary-directory>` passed.
- `node scripts/vmms-cf-ledger-recovery-proof.mjs` with the disposable PG17, exact baseline/HV/edge/web bundles and fixture environment from the HV verification workflow passed. The edge bridge was ready on 399 and 400, the old worker rejected 400, and removing the profile SELECT made the bridge fail closed.
- An unconfigured `bun run verify` failed because its full local database/browser/tool prerequisites were absent. It is not full release evidence.

## Production boundary

No production writes or deployments were performed. Obtain exact approval for migration 400 and the compatible Cloudflare bridge before rollout. Read-only production metadata identified vmms_migrator as owner of all ten tables and the payroll policy function. The function grant option was confirmed. The migration requires this existing identity; confirm the actual approved connection uses it and stop otherwise. Verify the current production ledger and restricted runtime metadata before rollout. Deploy and verify the bridge on 399 first, apply only 400 with the approved identity, verify the bridge and repeat the signed-in screens. Retain a compatible bridge for rollback after 400. Do not revert to a 399-only Worker after the migration. Further role and action acceptance remains open.

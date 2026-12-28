# Readable site links

The workspace previously redirected legacy site IDs after navigation, but several rendered links still exposed IDs in their destinations. Site links now resolve through the authenticated site's display name and code before rendering. Duplicate names and codes use the existing stable suffix. Legacy direct links still resolve through the authorized site list. API requests continue to use canonical IDs.

## Verification

- `bun run lint`, `bun run typecheck` and `bun run --filter @vmms/web test` passed.
- `node --import tsx scripts/g2-browser-proof.mjs --run --inspection` passed against disposable PostgreSQL and Chrome, including the readable related-job link and G2 approval and denial paths.
- `node --import tsx scripts/role-workspace-browser-proof.mjs --run` checks rendered navigation and page links for site IDs, cross-tenant denial, page errors and narrow-screen overflow.
- Cloudflare web build and Wrangler dry-run passed.

## Operational limits

This change does not alter evidence storage, approval grants, production data or the 192-entry migration ledger. Production evidence scanning and HV permits remain subject to the separately documented authority and infrastructure decisions. Synthetic browser coverage is not physical-device or staff acceptance.

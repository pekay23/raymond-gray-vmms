# Catalogue proposal verification

Migration 390 is local only. Catalogue proposals preserve immutable revisions,
actor and grant snapshots. The read and prepare capabilities must be separately
assigned. No grant is created by the migration. Source references are text;
evidence attachment purpose and scope remain under REV-048.

Checks performed

- `bun run typecheck`
- `node --import tsx scripts/vmms-local-journey-runner.mjs --tests` — 280 API
  passed, 1 skipped, 63 web passed. PostgreSQL tested revision concurrency,
  idempotent replay, changed payload conflict, revocation, tenant isolation,
  immutable records and event counts.
- `VMMS_BROWSER_CHANNEL=chrome VMMS_BROWSER_OUTPUT_NAME=parts-catalogue-local VMMS_BROWSER_UI_ONLY=1 node --import tsx scripts/vmms-local-journey-runner.mjs --check=work-plan-browser --parts`
  — passed with synthetic grants and disposable PostgreSQL. See
  [browser results](parts-catalogue-local/results.json).

Supplier association is not implemented. REV-048 leaves the responsible
authority and supplier field visibility unresolved. Receipt capture also needs
approved quantity, serial and evidence rules. No usable stock, purchase,
fitment or financial approval is created. Full requirements remain open.

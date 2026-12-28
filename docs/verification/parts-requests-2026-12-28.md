# Structured parts request verification

Scope is the local request and sourcing workflow. Full inventory acceptance
remains open.

- `bun run typecheck`
- `node --import tsx scripts/vmms-local-journey-runner.mjs --tests`
- `VMMS_BROWSER_CHANNEL=chrome VMMS_BROWSER_OUTPUT_NAME=parts-requests-local VMMS_BROWSER_UI_ONLY=1 node --import tsx scripts/vmms-local-journey-runner.mjs --check=work-plan-browser --parts`

The browser run passed against disposable PostgreSQL with synthetic accounts
and scanner results. It exercised technician submission with a photo, Parts
review and sourcing update, and rejection of wrong-actor, cross-tenant and
stale-revision requests. See
[results](parts-requests-local/results.json).

Migration 389 is registered for local testing only. Production evidence
configuration, physical devices, purchasing and stock authority were not
verified. No production data was changed.

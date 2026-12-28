# Parts and inventory layout verification

The workspace uses responsive tables for technician requests, catalogue proposals
and stock receipts. Each row opens an accessible detail area for the existing
actions and history. Filtering applies to the current page of results. Narrow
containers show labelled records. No server permissions or stock rules changed.

Supplier status changes retain their required audit reason. The field now
asks why the supplier is being activated or deactivated and explains where the
note is saved.

## Checks

- `bun run typecheck` passed.
- `VMMS_BROWSER_CHANNEL=chrome VMMS_BROWSER_OUTPUT_NAME=parts-redesign-local VMMS_BROWSER_UI_ONLY=1 node --import tsx scripts/vmms-local-journey-runner.mjs --check=work-plan-browser --parts` passed.
- Chrome checked filtering, keyboard disclosure and document overflow at nine widths from 280 to 1440 pixels. See [responsive results](parts-redesign-responsive.json).
- [Browser journey results](parts-redesign-local/results.json) cover requests, catalogue and inventory actions.

Physical devices and production data were not tested. Changes remain uncommitted.

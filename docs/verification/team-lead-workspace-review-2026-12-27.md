# Team Lead workspace review

Reviewed the signed-in local synthetic Team Lead workspace, including Today, assigned jobs, work-order details, requests, service history, documents, vehicle learning, employment and vehicle HR. The signed-in account had no assigned jobs. Empty lists and missing approved material remain visible.

## Changes

- Team Lead-only navigation no longer offers vehicle intake. Combined Service Advisor placements retain their intake navigation.
- Work-order details link back to assigned jobs. Team Lead-only views hide intake and customer-concern entry, and offer task planning only when the current server projection permits work-plan preparation.
- Unassigned leads see management review and assignments in a disclosure. Supervisor completion preparation is also collapsed for leads.
- Unassigned leads no longer see evidence upload or diagnostic recording controls. Hold reporting remains available.
- Existing server checks still determine grants, qualifications, assignments and protected transitions. These presentation changes do not establish new server authorization rules.

## Verification

The synthetic disposable PostgreSQL browser journey passed in UI-only mode. It exercised assigned and unassigned leads, work planning, supervisor handoff and hold handling. The initial rerun failed because the test expected a collapsed section to be visible. The test now opens it and asserts the unassigned controls are absent. PDF extraction and pagination inspection were skipped because Poppler is unavailable.

Commands from the isolated checkout

```sh
bun run --filter @vmms/web typecheck
bun run --filter @vmms/web test
bun run --filter @vmms/web build
VMMS_BROWSER_UI_ONLY=1 VMMS_BROWSER_OUTPUT_NAME=team-lead-review-work-plan-ui node --import tsx scripts/vmms-local-journey-runner.mjs --check=work-plan-browser
codegraph affected apps/web/src/pages/work-order.tsx apps/web/src/workspace-navigation.ts apps/web/src/work-order-evidence.tsx
codegraph sync
git diff --check
```

Browser results and screenshots are in [the UI report](team-lead-review-work-plan-ui/results.json). No production records, permissions or deployments were changed. Staff acceptance and physical-device checks remain open.

## Full PDF recheck

Installed Homebrew Poppler 26.12.0 locally. Both `pdftotext` and `pdfinfo` resolve from `/opt/homebrew/bin`. The full browser journey passed all 86 checks with PDF inspection enabled, including selectable text, report pagination and the Team Lead task-progress PDF.

```sh
HOMEBREW_NO_AUTO_UPDATE=1 brew install poppler
VMMS_BROWSER_OUTPUT_NAME=team-lead-full-pdf node --import tsx scripts/vmms-local-journey-runner.mjs --check=work-plan-browser
```

[Full PDF results](team-lead-full-pdf/results.json)

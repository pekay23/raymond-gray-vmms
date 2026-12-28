# PDF and report visual review

Synthetic reports were generated, rendered with Poppler and inspected locally. The review covered the first and last pages of the workshop and checklist reports, task progress, the service-centre overview and signed EV reports.

## Results

- The work-order and workshop reports now use wider print metadata columns and separate evidence rows.
- The overview print layout was tightened after its disclaimer spilled onto a mostly empty second page. The synthetic overview now fits one page.
- The signed EV post-repair report now has clear sections and numbered pages. Empty assessment sections explicitly say no entries were recorded.
- All seven sample PDFs contain selectable text. The full PostgreSQL work-plan browser journey passed 86 checks. Checklist and overview browser checks passed with synthetic API responses.
- The CSV template download was checked in Chromium for its filename and contents. The disposable PostgreSQL billing test checked ledger CSV rows, totals, headers and line endings. A live production export was not tested.
- EV report generation, signature verification and tamper detection passed with an ephemeral test key. Previously issued signed files remain unchanged.

## Samples

- [Workshop service report](report-pdf-journey/pdf-visuals/workshop-service-report.pdf)
- [Work-order summary](report-pdf-journey/pdf-visuals/work-order-summary.pdf)
- [Task progress](report-pdf-journey/pdf-visuals/task-progress-report.pdf)
- [Maintenance checklist](report-visual-review-2026-12-27/maintenance-checklist.pdf)
- [Service-centre overview](report-visual-review-2026-12-27/service-centre-overview.pdf)
- [EV assessment](report-visual-review-2026-12-27/ev-assessment.pdf)
- [EV post-repair](report-visual-review-2026-12-27/ev-post-repair.pdf)

[Browser journey results](report-pdf-journey/results.json)

## Commands

```sh
VMMS_REPORT_VISUALS=1 VMMS_BROWSER_OUTPUT_NAME=report-pdf-journey node --import tsx scripts/vmms-local-journey-runner.mjs --check=work-plan-browser
node --import tsx scripts/vmms-local-journey-runner.mjs --billing
VMMS_REPORT_VISUALS=1 VMMS_BROWSER_CHANNEL=chrome node scripts/work-order-checklist-report-browser.mjs
VMMS_REPORT_VISUALS=1 VMMS_BROWSER_CHANNEL=chrome VMMS_WEB_ORIGIN=http://127.0.0.1:5198 node scripts/head-overview-browser.mjs
VMMS_WEB_URL=http://127.0.0.1:5198 node scripts/greenfield-payroll-browser.mjs
VMMS_REPORT_VISUALS=1 node --import tsx --test apps/api/test/ev-report-document.test.ts apps/api/test/ev-report-integrity.test.ts
bun run typecheck
```

The overview and CSV browser checks used a temporary local Vite server on port 5198. Browser fixtures and reports contain synthetic data. Staff acceptance, production deployment and production identity remain unverified.

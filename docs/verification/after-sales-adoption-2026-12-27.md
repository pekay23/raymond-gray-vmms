# After-sales recommendations implementation review

The [source comparison](after-sales-finance-workshop-comparison-2026-12-27.md) identifies the reference patterns and the boundaries for adoption.

## Implemented

- Work orders show a linked billing summary of approved charges, invoice revisions and allocated payments with receipt links. Financial detail requires current site reporting and invoice-read grants.
- Payer statements show issued invoices, allocated payments, credit notes and verified refunds, with date filters, opening and closing balances, currency separation, print and CSV. Unallocated payments are excluded. Reports fail explicitly above the supported record limit.
- Finance overview offers restricted open-invoice age detail and monthly invoiced, verified payment and refund activity. Reporting months use UTC and age is measured from issue. Head aggregate access remains separate.
- Scope proposals support currency selection and exact amounts using the existing proposal and payer-response contracts. A proposal does not authorize repair or issue an invoice.
- Advisor work orders link other visits for the vehicle without a recorded handover. Intake evidence names are visible with the recorded facts. The warning allows valid simultaneous visits.
- Existing branded financial documents, immutable facts and grant-controlled commands remain in place.
- New requests now offer optional call prompts for each service type. The prompts capture reported observations through the existing fields and do not book visits, confirm safety or authorize work.

## Remaining decisions and limits

A separate Accounts estimate return/approval workflow needs an approved authority and revision contract. Existing scope proposals and payer responses do not establish that authority. Banking completion and reconciliation evidence standards, follow-up thresholds, payment instructions and additional document delivery need Finance approval before new actions or mandatory fields can be introduced. No reference tax rates, sales guarantees or showroom ownership were imported.

The linked summary is available only to users with the necessary finance grants and work-order access. Browser verification tested its API as Finance and tested denial of the work-order workspace for that role. A combined authorized account has not been browser-verified. Physical workshop and production acceptance remain open.

## Local verification

- `node --import tsx scripts/vmms-local-journey-runner.mjs --billing` passed with disposable PostgreSQL.
- `node --import tsx scripts/vmms-local-journey-runner.mjs --tests` runs the full suite against disposable PostgreSQL. The API suite passed 276 tests with one skipped, and the web suite passed 62 tests.
- `bun run typecheck`, `git diff --check` and `codegraph sync` passed.
- `codegraph affected apps/api/src/vehicle-billing-workspace.ts apps/web/src/vehicle-commercial-summary.tsx` selected seven test files.
- With `VMMS_LOCAL_ORIGIN=http://127.0.0.1:63183` and `VMMS_LOCAL_ACCOUNTS` pointing to the temporary synthetic accounts file, `node scripts/finance-commercial-summary-browser.mjs` passed.
- With the same environment, `node scripts/after-sales-workshop-browser.mjs` passed with a seeded repeat visit at 320, 390, 768 and 1440 pixels.
- The separate full `--check=work-plan-browser` run was interrupted after it did not complete promptly. Its result is unverified.

All data was synthetic. No production database, external provider or deployment was changed. Changes remain uncommitted for review.

## Call prompts verification

The real local service-request browser proof now checks the prompts for all five request types before continuing the existing PostgreSQL response-loss and callback journey. The proof, automated accessibility checks, four responsive widths, lint, typecheck, web tests and Cloudflare build/dry-run passed. No request schema or authority rules changed.

# Finance / Billing workspace review

The Finance / Billing role now has a discoverable vehicle finance overview independent of the disabled Finance setup module. Today links to the overview. The billing workspace appears in More sections when the staff member holds a current billing grant.

The workspace presents site-scoped invoice, charge and allocation records under existing row policies. It exposes only actions supported by current grants and uses the existing server commands, evidence checks, independent approval rules, idempotency and version checks. The server remains authoritative. The overview displays currency amounts and separates refunded and net verified payments.

A local-only fixture creates two synthetic GHS invoices, an externally verified payment, an allocation, a receipt and three approved PDF documents. Its grants are limited to the disposable database. No payment provider or messaging transport is contacted. The seeded approvals are test examples and do not establish operational Finance authority.

## Verification

- `bun run typecheck` passed.
- `node --import tsx --test apps/api/test/migration-plan.test.ts apps/web/src/workspace-navigation.test.ts` passed 20 tests.
- `node --import tsx scripts/vmms-local-journey-runner.mjs --billing` passed against disposable PostgreSQL, including billing workspace access and denial of raw records to the Head aggregate-only account.
- `node --import tsx scripts/vmms-local-journey-runner.mjs --interactive --no-open --seed-hr-examples --seed-finance-examples --reuse-accounts="$VMMS_LOCAL_ACCOUNTS"` started the disposable local workspace. The private account file must exist and contain the existing synthetic accounts.
- `VMMS_LOCAL_ORIGIN=http://127.0.0.1:57397 VMMS_LOCAL_ACCOUNTS="$VMMS_LOCAL_ACCOUNTS" node scripts/finance-billing-workspace-browser.mjs` passed in Chrome at 390px. It checked the overview, invoice list, allocation form, receipt reference, three PDF downloads and horizontal layout. No financial actions were submitted by the browser test.
- `codegraph sync`, `codegraph affected apps/api/src/vehicle-billing-workspace.ts apps/web/src/vehicle-billing-workspace.tsx apps/web/src/workspace-navigation.ts` and `git diff --check` passed.

Production deployment, migration and operational financial approval remain pending. This review does not close P09 or establish full acceptance. Migration 388 is in the local review ledger only.

## Clickable records and action placement

The workspace now places financial actions above the records. Invoices, charge proposals, approved charges, verified payments, allocations and receipts link to individual detail pages. Detail pages use the existing Raymond Gray report logo and link to related records and approved PDFs where the viewer has access. Technical IDs are under Record references. Dates use the selected site's time zone.

- `bun run typecheck` passed.
- `node --import tsx scripts/vmms-local-journey-runner.mjs --billing` passed with detail access checks and cross-site denial.
- `VMMS_LOCAL_ORIGIN=http://127.0.0.1:57816 VMMS_LOCAL_ACCOUNTS="$VMMS_LOCAL_ACCOUNTS" node scripts/finance-billing-records-browser.mjs` passed in Chrome for invoice, charge, payment, allocation and receipt navigation, branded PDF download, action placement and 320, 390, 582 and 1024px layouts. The browser check did not submit financial commands.
- The first browser check exposed an invoice-number display issue, which was corrected. Layout checks wait for responsive layout to settle after resizing.

The updated local workspace was launched with `--interactive --no-open --seed-hr-examples --seed-finance-examples --reuse-accounts="$VMMS_LOCAL_ACCOUNTS"`. The account file contains private synthetic credentials. Production remains untouched.

## Earlier local workspace compatibility

The workspace on port 57397 predates the detail API. Its frontend received the new links through Vite, causing 404s. The frontend now detects the older workspace response and renders its authorised record summaries without calling unavailable detail routes. Full invoice lines and PDF links remain available on the updated API.

- `VMMS_LOCAL_ORIGIN=http://127.0.0.1:57397 VMMS_LOCAL_ACCOUNTS="$VMMS_LOCAL_ACCOUNTS" node scripts/finance-billing-legacy-browser.mjs` passed for invoice, charge, payment and receipt links.
- `bun run typecheck`, `git diff --check` and the full Chrome detail journey on port 57816 passed.
- The old workspace can show only the fields returned by its existing API. The summary view identifies this limit.

## Compact references

Billing record references display the first eight characters of UUIDs. Staff references include the available display name. Copy ID copies the complete identifier, with the full value shown if clipboard access is unavailable. The work order's human-readable reference remains visible in the main details.

The Chrome billing journey passed with an additional check for abbreviated references and copying the full staff ID. Web typecheck and `git diff --check` passed.

## Financial document presentation

Replaced the generic payload tree with document, legal profile and billing contact summaries. Amounts use the approved profile currency and precision. Invoice descriptions and tax amounts have readable labels. Internal IDs remain in the records and links, with restricted contact information withheld according to existing permissions. Document preparation accepts amounts in the selected profile currency and converts them to the stored representation.

- `bun run --filter @vmms/web typecheck` and `git diff --check` passed.
- `VMMS_LOCAL_ORIGIN=http://127.0.0.1:57816 VMMS_LOCAL_ACCOUNTS="$VMMS_LOCAL_ACCOUNTS" node scripts/finance-documents-presentation-browser.mjs` passed in Chrome with synthetic records at 320, 390, 582 and 1024px.
- The same environment with `node scripts/finance-billing-records-browser.mjs` passed the linked billing and PDF regression journey.
- `codegraph sync` and `codegraph affected apps/web/src/vehicle-admin-workflows.tsx` completed. The latter identified `apps/web/test/checklist-preparation.tsx`.
- No financial actions were submitted. Production and operational Finance acceptance remain pending.

## Currency selector and presentation follow-up

Billing policy, charge proposal and externally verified payment forms now offer a currency selector with GHS selected initially. Allocation amounts use the selected invoice's currency. The selector lists currencies supported by the browser's internationalisation API. Server approval and currency checks remain unchanged.

Shared command forms no longer display raw saved response JSON. Payroll statement and partner claim displays use formatted currency amounts. Payroll review and shared record summaries omit internal identifier fields. Some specialised workflows still require evidence identifiers because their APIs do not return a selectable reference. A complete role-by-role acceptance pass remains pending.

Web typecheck, `git diff --check`, the Chrome billing journey (including changing the selector from GHS to USD without submitting), and the financial document presentation journey passed. `codegraph sync` and `codegraph affected` completed.

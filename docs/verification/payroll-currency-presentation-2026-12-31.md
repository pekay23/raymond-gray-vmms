# Payroll currency presentation

Payroll policy amounts are entered in the selected currency, initially GHS.
The form converts exact decimal amounts to the integer units required by the
existing API. Currency precision and range are validated before submission.
The posting confirmation formats the server's verified currency and total.
Older idempotent responses without a currency show the count without a total.

The API checks that the verified statements share one currency before
posting. No policy, payroll activation or payment behavior changed.

Verification passed `npm run verify` (31 checks),
`npm run verify:release-evidence`, and
`VMMS_WEB_URL=http://127.0.0.1:5199 npm run verify:greenfield-browser`
against a local Vite server at 375px and 1440px. The browser check verifies
exact submitted units and invalid maximum rejection. The PostgreSQL payroll
test checks the returned currency. Staff and Finance acceptance remain open.

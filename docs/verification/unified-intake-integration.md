# Unified intake integration verification

Branch `codex/vmms-unified-integration`. Local synthetic verification only. No production migration, deployment, messaging or payment has been performed.

## Decisions

The owner chose work order before quote, with the draft order carrying no permission to begin. MTN MoMo merchant payment is the preferred external method, with bank transfer as an alternative. Merchant and bank destinations remain unconfigured pending verification. See [management reminders](../decisions/customer-intake-management-reminders.md).

## Acceptance coverage

| Addendum case | Local evidence | Remaining |
|---|---|---|
| A1 New WhatsApp customer | Signed synthetic webhook replay, single enquiry and draft, duplicate and changed event checks | Provider onboarding, verified new-customer binding and live delivery |
| A2 Phone to online | Browser assisted intake, channel switch, stable reference, owner continuation with one-use token | Secure pending-draft registration and Vehicle Services integration |
| A3 Corporate driver | Scoped corporate delegation, limits, independent grant and revocation PostgreSQL checks | Full fleet and insurer workflow and approved delegation policy |
| A4 Payment pending | Existing external verification and payment preference tests | Advance clearance and allocation policy before dispatch |
| A5 Catchment and EV | Existing restricted PostgreSQL catchment suite and G2 denial checks | Management policy and real operational UAT |
| A6 Supplementary work | Existing versioned G2 scope and signed decisions | End-to-end incremental funding and approval acceptance |
| A7 No job or outage | G2 refuses unlinked work; guarded unlink; synthetic replay and rollback | All writer and outage operational exercises |
| A8 Closure | Existing G3–G5 and settlement foundation | Integrated reconciliation, rewards, partner settlement and signed UAT |

The [implementation plan](../delivery/customer-intake-service-control-plan.md) defines CI01–CI13. The tracker records partial implementation and keeps verification open until the required evidence is available.

## Reproduction

Run `bun run typecheck`, `npm run docs:check` and `npm run docs:test`. The disposable database harness `node scripts/unified-local-verification.mjs` runs the standard suite. Set `VMMS_PG_BIN` to a local PostgreSQL binary directory. It creates and removes an isolated loopback cluster and supplies synthetic database URLs.

For focused restricted-role tests run `node scripts/workshop-hr-integration-postgres-proof.mjs` with the same binary setting. For the browser proof run `node --import tsx scripts/enquiries-browser.mjs --run` with the same setting and local Chromium support. Browser evidence covers staff intake, owner issuance, report access, payment preference and responsive layout.

## Release

Review the exact source and migration diff, full test results and scoped database grants before staging. Keep the existing production ledger intact until a reviewed migration plan is prepared. Stage against synthetic records, verify rollback and restoration, and obtain the specific release decision. Live WhatsApp, financial destinations, new registration, advance clearance and customer delivery remain pending. Full acceptance requires named staff and management sign-off.

## Local results

- Standard suite on disposable PostgreSQL 18 — API 328 passed, 4 skipped, 0 failed. Web 79 passed, 0 failed.
- The separate restricted-role PostgreSQL proof passed through migration 410, including eight enquiry, corporate and sandbox cases, owner continuation replay, and four catchment cases. The standard suite skips the isolated enquiry and catchment suites, which this proof exercises.
- The S3/ClamAV and Workerd/R2 integration cases remain skipped in the standard suite. They require their separate service harnesses.
- Local Chrome and PostgreSQL enquiry proof passed at four viewport widths, including staff issuance, reporting, payment preference and accessibility checks.
- API and web typechecks, production builds, documentation checks and traceability tests passed. The web build reported a chunk-size warning.
- Production deployment, real payment, live WhatsApp, new-customer binding, full financial clearance and staff acceptance remain pending.

## Editable commercial configuration

The Billing workspace exposes Payment destinations, tariffs, taxes and discounts to staff with the current Finance policy approval grant. Staff can enter MTN Pay ID or merchant SIM number, merchant name, bank name, account name and account number, currency, service tariff lines, tax and discount basis points. Unknown values can remain blank. Each save creates an immutable revision with a reason and grant snapshot. Concurrent edits require a reload. Bank and merchant details are restricted to the scoped Finance reader and are excluded from general audit payloads.

These are proposals pending confirmation. Saving does not change issued invoices, effective tariffs, customer payment instructions or verified payment records. Approved tariff and tax rules still follow the existing effective policy workflows. A destination publication and customer delivery workflow remain to be implemented before live instructions can be sent.

The restricted PostgreSQL proof exercises editing, replay, stale revisions, Finance access and audit redaction.

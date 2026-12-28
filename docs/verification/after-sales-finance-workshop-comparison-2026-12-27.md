# After-sales reference review

## Recommendation

Adopt the job-linked financial views, estimate handoff, payment entry guidance, receivables reporting and inspection evidence presentation. Keep VMMS ownership, safety gates, financial grants and immutable financial facts. The reference is a showroom and sales operation with an aftersales workshop. Raymond Gray's service centre can operate independently and work with separately identified partners.

This is a source review of /Users/pekay/Projects/after-sales and the current VMMS checkout. No reference code, database, live records or deployment was changed. The recommendations below are proposals for review, not approved Finance or technical policy.

## Financial workflows

| Reference evidence | Apply to VMMS | Decision |
| --- | --- | --- |
| `src/components/billing/JobBillingSection.tsx` shows job charges, estimates, invoices and balance links together | Put a compact commercial summary on the work order, with links to the applicable records and clear next actions for the viewer | Adopt presentation. Keep existing site and grant checks. |
| `src/lib/billing-config.ts` models part, labour and other lines with descriptions, part numbers, quantities and prices | Present itemized approved source lines and distinguish labour, issued parts and approved external charges | Adapt. Use actual approved source revisions, rates and stock issues. Do not treat notes or requests as chargeable work. |
| `src/app/(app)/estimates/actions.ts` supports draft, Accounts review, return with reason, acceptance and copying to job billing | Show estimate revisions and review/return reasons; link an accepted estimate to a specific work order | Adapt. Customer acceptance is not technical approval or invoice issuance. Prevent duplicate charges on retry. |
| `src/lib/billing-config.ts` builds a dated debit/credit ledger with opening and closing balances | Provide a payer statement with linked invoice and payment entries, period filters and running balance | Adopt the presentation. Derive it from issued invoices, allocations and corrections, with currency separated. |
| `src/lib/receivables-calc.ts` and `src/app/(app)/accounts/ReportParts.tsx` show ageing, debtors, monthly invoiced/received totals, collection rate and payment methods | Add drill-downs from Finance overview to dated records, outstanding balances and follow-up queues | Adapt. Keep the documented invoice-age definition. Any due-date ageing or escalation thresholds require approval. Define the collection-rate denominator explicitly. |
| `src/app/(app)/billing/invoices/[id]/InvoiceActions.tsx` show payment method, date, reference, recipient and banking completion | Make externally verified payment entry clear and flag missing reconciliation evidence, including cash or cheque banking where applicable | Adapt. A payment is an independently verified fact. Allocation and receipt issuance remain separate. |
| `src/components/billing/BillingDocument.tsx` provides an A4 document, line descriptions, totals, payment information and PDF sharing | Keep branded Raymond Gray invoice, estimate and receipt layouts, with clear payer and vehicle references, currency and partial-payment balance | Adopt layout ideas only. Use approved RG identity and immutable snapshots. Sending requires verified recipient and approved transport. |

The reference's editable invoice/payment records and delete-to-undo behavior are inappropriate for VMMS. Keep append-only corrections, independent decisions, evidence, audit snapshots, idempotency, concurrency controls and G5 separation. Do not copy its invoice prefix, logo, tax rates, payment instructions, approval roles, or default commercial thresholds. Do not assume showroom guarantees represent cash.

## Workshop workflows

| Reference evidence | Apply to VMMS | Decision |
| --- | --- | --- |
| `src/lib/inspections-config.ts`, `src/lib/inspections.ts` and inspection photo slots capture complaint, mileage, battery level, warning lights, belongings, body condition and scans | Provide a concise intake condition summary with relevant photos and links to the job | Adapt existing intake and inspection views. Record unknown answers explicitly and use approved retention rules. |
| `src/lib/logs/issues-config.ts` tracks severity, root cause, actions, parts waiting, follow-up and resolution | Make the work-order queue show blockers, evidence, next action and owner | Adopt the usability pattern. Safety holds and independent inspection remain separately enforced. |
| `src/lib/logs/maintenance-config.ts` records task cards, scans, technician, checkout and customer contact | Show task evidence, assigned technicians and collection/callback progress on one work-order timeline | Adapt to versioned tasks, authorisation and handover. Keep customer contacted, collected and released distinct. |
| `src/lib/logs/pdi-extras.ts` preserves checklist labels and checker/time and groups sections | Retain checklist snapshots with named staff, evidence and change history | Adopt the snapshot approach. Keep showroom PDI and sales handoff optional and distinct from service-centre PDI. |
| `src/lib/open-jobs.ts` and `src/components/logs/OpenJobs.tsx` identify an existing open job for a vehicle | Offer related open work before creating another visit | Adapt. Warn and link; legitimate simultaneous jobs must remain possible under approved rules. |
| `docs/plans/service-request-call-guide.md` proposes contextual call scripts and draft intake | Offer short advisor prompts for known clients, new clients and roadside requests | Useful later. Show safety questions early and collect preferred times separately from confirmed bookings. The document is a plan, not proof of deployment. |

Keep EV Afriq sales-team ownership, sold-car handoff, showroom/storage-yard labels and sales-only PDI outside the default RG workflow. Add partners through scoped records where appropriate. High-voltage work, safety release and independent inspection must continue to follow approved technical authority and evidence rules.

## Suggested order

1. Review the existing billing and work-order screens against the job-linked summary and statement drill-down patterns. Reuse existing records and permissions.
2. Verify receivables exports and follow-up queues against approved definitions, including partial payments, refunds, unmatched funds and guarantees.
3. Review estimate revision and return-for-correction usability, then inspection evidence and open-job navigation.
4. Test each affected role at desktop and mobile widths, including denied access, missing data, stale versions and retries. Run PostgreSQL concurrency checks for any changed financial transition.
5. Resume the next role review after agreeing which additions are needed. Finance policy, grant provisioning and operational acceptance remain separate approvals.

## VMMS baseline

See [manual finance](../architecture/manual-finance.md), [vehicle HR and billing](../architecture/vehicle-hr-and-billing.md), [work-order lifecycle](../architecture/work-order-lifecycle-and-booking.md), and [finance workspace verification](finance-billing-workspace-review-2026-12-27.md). Existing billing, financial document, management ledger and payroll work should be checked before adding duplicate screens.

## Follow-up on 28 December

The clean after-sales checkout at `234375d` adds Accounts reporting,
client balances, spreadsheet exports and a receipt register. Its estimate
review is also visible at `beab717`. The existing VMMS payer statements,
restricted receivables, document snapshots and independent decisions cover
the corresponding concepts. Spreadsheet and payment presentation do not
authorize a new accounting policy. The reference's editable payment
instructions and MoMo details require Finance verification before adoption.

The intake now shows up to five same-site jobs for the selected vehicle
without a recorded commercial handover. Links open in a new tab so the
intake draft is preserved. The server checks work-order access, audits the
read and exposes no financial details. A job without a handover is not
necessarily technically open. The advisor still decides whether the visit
belongs to an existing job. The synthetic PostgreSQL and Chromium checks
cover the scoped result and navigation.

# Parts and inventory role review

## Browser

The local synthetic Parts & Inventory account opens Today. The workspace and
role remain visible in navigation. The repeated site-name eyebrow on Today
was removed. The page shows attendance, work orders and controlled documents.

## Implementation gap

The current application has no dedicated parts catalogue, stock ledger,
receiving, reservation, issue/return or inventory-count workspace. Existing
work-order access does not establish stock availability or purchasing authority.
Do not interpret task notes as stock movements or approved charges.

Requirements R-M-0028, R-M-0078, R-M-0080, R-M-0081, R-M-0082 and R-M-0168,
alongside BR-11 and AT-13, describe the required parts controls. A subsequent
implementation needs site-scoped catalogue and fitment records, distinct
purchasing and technical approval evidence, lot/serial and quarantine
handling, transactional reservations and issue/return, and traceability to
the work order, vehicle and task. Counts, variances, backorders and supplier
nonconformance also need acceptance evidence.

No purchasing limit, fitment approval, stock quantity or authority grant was
invented during this review. Production data and grants were untouched.

## Screen-by-screen follow-up

Reviewed Today, navigation, work-order list and detail, Documents, Vehicle
learning, My employment and pay, My leave and corrections, and Clock in and
out in the local synthetic browser session. Documents and learning had no
published reference items in this fixture. Employment and attendance showed
the caller's own records.

Removed reception entry points and irrelevant workflow filters for Parts-only
staff. The Parts work-order detail now shows vehicle context, planned tasks and
safety holds, with a hold-reporting action. Workshop editing of intake,
concerns, planned tasks, diagnostic findings and work-order evidence is rejected
for Parts-only accounts on the server. Combined workshop roles retain their
existing access. This guard does not replace the separate action-specific
authority checks required elsewhere.

The leave page now links to the attendance clock and omits the redundant
employment-profile panel for staff without review access. Browser checks
confirmed the revised list, detail and leave page. No inventory transactions
or real stock data were created.

Checks: `bun run typecheck` passed. The disposable local
`node --import tsx scripts/vmms-local-journey-runner.mjs --tests` run passed
with 278 API tests, one skipped, and 63 web tests. The new Parts guard unit test
covers denial and combined roles. The browser was read-only for this review.

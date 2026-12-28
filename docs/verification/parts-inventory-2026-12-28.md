# Parts inventory owner decisions and local verification

The owner selected the following rules on 28 December 2026.

- Head of Service Centre, Parts & Inventory and Parts Logistics may associate
  suppliers and manage custody. Technician placements are excluded from these
  actions, including accounts also holding an eligible role.
- Countable pieces, sets and packs use whole quantities. Measured metres,
  litres and kilograms support decimals. The implementation supports up to
  three decimal places using exact numeric storage and integer arithmetic.
  No automatic unit conversion is performed.
- A serial identifies one piece and is unique within the organisation after
  trimming and uppercasing. A replacement retains the original serial. Cross-site
  serial transfers are not implemented.
- Receipts enter quarantine. Release requires an independently assigned,
  current `parts.stock.release` grant and a Quality Inspector placement.
  Receivers and staff who returned the goods cannot release them. The
  inspector records an evidence reference. No real grants are seeded.
- Reservations consume released availability. Issues consume reservations.
  Returns enter quarantine for independent reinspection. Receipt correction
  reverses the entire receipt and creates a linked replacement. Outstanding
  reservations and issued quantities must first be cancelled or returned.
- Repeated supplier document references are retained as separate receipt facts
  to support partial deliveries. They do not automatically merge quantities.
  Serial uniqueness and idempotency remain enforced.

Supplier association is a custody action. It grants no purchasing, payment,
fitment, technical work or financial authority. Role placement and grant
snapshots are recorded in the command audit. Evidence attachments for receipt
inspection and controlled fitment approval remain separate follow-up work.

## Verification

- `bun run typecheck`
- `node --import tsx scripts/vmms-local-journey-runner.mjs --tests`
- `VMMS_BROWSER_CHANNEL=chrome VMMS_BROWSER_OUTPUT_NAME=parts-inventory-local VMMS_BROWSER_UI_ONLY=1 node --import tsx scripts/vmms-local-journey-runner.mjs --check=work-plan-browser --parts`

Restricted disposable PostgreSQL tests cover role denial, independent release,
concurrent reservation, quantity validation, serial duplication, reversal and
replacement, tenant/site isolation, audit and append-only privileges. Chrome
exercised association, receiving, inspection release, reservation, issue and
return. See [browser results](parts-inventory-local/results.json).

The local browser originally used an older API process that returned 404 for
the new routes. A fresh disposable workspace was started and authenticated
requests to the parts routes returned 200. Production migrations, real grants
and real stock were untouched. Full procurement, fitment, stock counts,
supplier claims, costing and financial approval remain open.

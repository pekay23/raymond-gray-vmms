# Historical platform vehicle archive

The corporate platform retains its original records and public references. The restricted Historical vehicle bookings view in VMMS stores immutable historical snapshots for independent review. This is a separate path from live booking intake. Importing a snapshot creates no job, invoice, verified payment, technical sign-off or payroll entitlement.

## Transfer procedure

1. Confirm the organisation and site, authorised operators, retention requirements and approved confidential transfer channel. Provision `legacy.vehicle.read`, `legacy.vehicle.import` and `legacy.vehicle.review` separately. The importer and reviewer must be different people.
2. On the platform, use the explicitly authorised read-only database URL with `bun scripts/export-legacy-vehicle-bookings.ts /secure/external/path/bookings.jsonl --write`. The script requires the additive platform booking schema, uses a read-only repeatable-read transaction, and creates a new file with mode 0600 outside the repository.
3. Verify counts and source references. Securely split exports larger than 20 MB. The export includes contact and vehicle details, reported facts, historical status and amounts, photo references and transfer metadata. Photo content and unrelated HR, estate and billing records are excluded.
4. In VMMS, select the correct site and use the restricted view to review and import each record. Repeating a command after a lost response is safe while the page remains open. A new import of the same source ID or reference is rejected.
5. A separate reviewer checks the original evidence, links to the correct existing service request or records an unmatched outcome with a reason. Later review revisions are append-only. No payment or sign-off is inferred from historical labels.
6. Reconcile counts and references, retain the audit trail and apply the approved retention policy to the export. Investigate mismatches before retiring source access.

## API

All endpoints require current site membership. Reads require `legacy.vehicle.read`, writes require the matching import or review grant and writable membership.

- `GET /api/v1/sites/:siteId/legacy-vehicle-bookings?offset=0&reference=` returns up to 100 summaries.
- `GET /api/v1/sites/:siteId/legacy-vehicle-bookings/:id` returns the restricted snapshot.
- `POST /api/v1/sites/:siteId/legacy-vehicle-bookings` accepts the version 1 JSON Lines record described by `legacySnapshotSchema` and requires an `Idempotency-Key` UUID.
- `POST /api/v1/sites/:siteId/legacy-vehicle-bookings/:id/review` accepts `expectedRevision`, nullable `requestId` and `reason` with an idempotency key.

No production export or import has been performed.

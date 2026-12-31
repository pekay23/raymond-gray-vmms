# Service Catchment and Recovery candidate

## Status

This candidate is based on VMMS main `c0bb3c1aa7e77aa5d25c67e62da9bbf99d418dce`. Migration `401_service_catchment_recovery.sql` follows the actual main ledger through 400. The production Worker and migration release gates remain on their existing reviewed baseline. The separate `cloudflare-catchment-candidate.ts` is a local review entry point. Nothing is deployed or activated.

VMMS owns operational decisions. Vehicle Services owns the customer journey and calls VMMS directly. Existing Platform and Vehicle Services v1 routes remain unchanged. No policies, grants, identities, rates, boundaries or partner offers are seeded.

## Staff API

All paths below are relative to `/api/v1/sites/:siteId/service-catchment`. Staff POST commands require writable membership, CSRF protection and a UUID Idempotency-Key. Reads require active membership. Each command checks its current signed grant. Exact input schemas and refinements are in [the schema export](service-catchment-schemas.json), [commands](../../apps/api/src/service-catchment.ts) and [policy](../../apps/api/src/service-catchment-policy.ts).

| Method and path | Grant |
| --- | --- |
| GET /policies | catchment.read |
| POST /policies | catchment.policy.prepare |
| POST /policies/:id/decision | catchment.policy.approve |
| POST /locations/geocode | catchment.quote.prepare |
| POST /location-reviews | catchment.quote.prepare |
| POST /manual-routes | catchment.route.approve |
| POST /accounts, /accounts/:id/revoke | catchment.membership.manage |
| POST /memberships, /memberships/:id/revoke | catchment.membership.manage |
| GET /v2-requests/:id | catchment.read |
| POST /v2-requests/:id/review | catchment.quote.prepare |
| POST /quotes | catchment.quote.prepare |
| POST /cases/:id/payer-approval | catchment.payer.record |
| POST /cases/:id/insurer-approval | catchment.insurer.approve |
| POST /cases/:id/safety-review | catchment.safety.review |
| POST /cases/:id/dispatch, /cases/:id/progress | catchment.dispatch |
| POST /cases/:id/actuals, /cases/:id/complete | catchment.complete |
| POST /cases/:id/actuals-approval | catchment.payer.record |
| POST /insurer-access, /insurer-access/:id/revoke | catchment.insurer.manage |
| POST /referrals | catchment.insurer.submit |
| GET /requests/:id | catchment.read |
| GET /insurer-requests/:id | catchment.insurer.read and current account/vehicle binding |

The geocode POST is a lookup and does not require an idempotency key. The optional provider requires separately approved HTTPS origin and token configuration. Without it, uncertain locations require review and road distances require approved manual estimates.

## Direct Vehicle Services v2

Registered POST paths are `/api/v1/integrations/vehicle-services/v2/requests`, `/tracking`, `/approvals`, `/zone` and `/invoice` under that same v2 prefix. Requests are unavailable by default. The first three preserve the proposed path names. The extended submission and result, plus zone and invoice, require explicit Vehicle Services review. See [the contract source](../../apps/api/src/vehicle-services-catchment-contract.ts) and the `proposed-v2/` entries in the schema export. The original four schemas remain in the export for comparison.

The service signs exact UTF-8 JSON bytes with HMAC-SHA256 over POST, path, ISO timestamp, delivery UUID and SHA-256 body digest, joined by newlines. Headers are `x-vehicle-services-key-id`, `x-vehicle-services-timestamp`, `x-vehicle-services-delivery-id`, `x-vehicle-services-body-sha256` and `x-vehicle-services-signature`. Clock tolerance is five minutes. Dedicated key IDs have inclusive start and exclusive expiry, with up to three overlapping keys. Keys and actors must differ from v1 and Platform. Never put keys in browser code.

Activation requires `CATCHMENT_V2_ENABLED`, `CATCHMENT_V2_CONTRACT_CONFIRMED` and `CATCHMENT_V2_EXTENDED_PROJECTION_CONFIRMED` all set to true, a separately provisioned organisation/site/actor, and a valid dedicated `CATCHMENT_V2_KEYS` secret keyring. Keys are JSON objects with id, secret, from and until. The actor needs current writable membership and separate `catchment.integration.submit`, `catchment.integration.read` and `catchment.integration.consent` grants. Invoice additionally requires `finance.invoice.read`. These settings are not supplied in production configuration.

An explicitly verified subject and vehicle reference must match a provisioned identity link to a verified canonical account and vehicle. Both evidence records must be accepted. Revocation blocks access and replay. Identity links are provisioned by a separately reviewed administrative process with evidence. The runtime can read but cannot create or alter them. Email matching is prohibited.

A UUID external request ID is stable across retries. Delivery UUID and exact body digest bind the atomic command receipt, mutation, event and outbox. A conflicting delivery or revision returns 409. A new revision is retained for staff review and invalidates earlier quote bindings for approval and dispatch. Retry the same delivery after a lost response, or use private subject-bound tracking. Do not automatically resubmit after an unknown outcome. Staff review the latest revision before producing a new quote.

Signed approval records consent intent against the current quote and payer. Staff independently verify payer evidence before dispatch. Callback does not authorize dispatch. Vehicle Services currently blocks acceptance. A new consent workflow, evidence verification, expiry and supplementary approval UX require agreement before enabling acceptance. The invoice projection is private, issued-only, payer-bound, and limited to invoices whose sources all belong to the scoped catchment case.

## Operations and Finance

Management must approve the exact reference point, 40 km boundary, measurement method, boundary handling and operating terms. Local services require an in-area pickup. Local recovery requires both endpoints in area. The inbound exception requires a verified Accra account and agreed in-area destination. Outward and outside-to-outside journeys are excluded. Uncertain pins require review. Capacity is not eligibility and no 24-hour service is assumed.

Tariffs define approved GHS rates, billable legs, premium rules, payer scope, membership benefits, tax and rounding. Supersession retains historical snapshots. Quote and actual changes require independent approval. Dispatch checks current qualifications, equipment, availability, EV assessment and open holds. Completed approved actuals enter existing Finance source approval and invoice checks. Insurer referrals are explicitly account/vehicle scoped. Regional partner tables are informational and marketplace dispatch is disabled.

## Vehicle Services review

The proposed contract-only worktree is `/Users/pekay/Projects/raymond-gray-vehicle-services-catchment-contract-review`. It is based on `4fbf4fae4d2bcef9e73bd0b5b41026d9ceccb662`. Its changes add capture metadata and the detailed result schema, with matching schema fixtures and gateway tests. The original Vehicle Services candidate remains untouched. The customer journey must pass through the captured source, timestamp and accuracy from its location component. The contract-only worktree has no customer UI or production identity implementation. The original candidate's strict schema rejects the extended result. Both teams must review and agree the extension, consent semantics, zone and invoice routes, and error handling.

## Release prerequisites

Obtain management boundary and operating decisions, Finance tariff/tax/rounding and payer terms, authorised staff and technical grants, audited identity provisioning, provider/privacy approval and hosted cross-app tests. Confirm the Vehicle Services identity and durable consent implementations. Review migration ownership, backups, checksums, actual deployed ledger and restricted role grants. The 401 migration is transactional. Roll back an uncommitted migration with the transaction; after writes, disable new submission and retain all records. Do not drop accepted data. Existing production migration and Worker entry points deliberately do not activate this candidate.

Regenerate schemas using `apps/api/node_modules/.bin/tsx apps/api/scripts/generate-catchment-contract.ts`. See [verification](../verification/service-catchment-recovery-local.md).

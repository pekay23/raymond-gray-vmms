# Service Catchment and Recovery candidate

## Status

This candidate incorporates VMMS main `e79240c369054a23d562e5861691ba72bd95826a` after reviewing its MFA reauthentication changes. The catchment branch began at `c0bb3c1`. The integrated candidate uses migration `403_service_catchment_recovery.sql` after the separate staff migrations 401 and 402. The production baseline remains 400. The production Worker and migration release gates remain on their existing reviewed baseline. The separate `cloudflare-catchment-candidate.ts` is a local review entry point. Nothing is deployed or activated.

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
| POST /requests/:id/insurer-payer | catchment.insurer.manage and existing active insurer access for the same vehicle |
| GET /requests/:id | catchment.read |
| GET /insurer-requests/:id | catchment.insurer.read and current account/vehicle binding |

The geocode POST is a lookup and does not require an idempotency key. The optional provider requires separately approved HTTPS origin and token configuration. Without it, uncertain locations require review and road distances require approved manual estimates.

## Direct Vehicle Services v2

Registered POST paths are `/api/v1/integrations/vehicle-services/v2/requests`, `/tracking`, `/approvals`, `/zone` and `/invoice` under that same v2 prefix. Requests are unavailable by default. The first three preserve the proposed path names. The extended submission and result, plus zone and invoice, require explicit Vehicle Services review. See [the contract source](../../apps/api/src/vehicle-services-catchment-contract.ts) and the `proposed-v2/` entries in the schema export. The core and extended schemas are included in the export. Runtime refinements require quote and disclosure fields together.

The service signs exact UTF-8 JSON bytes with HMAC-SHA256 over POST, path, ISO timestamp, delivery UUID and SHA-256 body digest, joined by newlines. Headers are `x-vehicle-services-key-id`, `x-vehicle-services-timestamp`, `x-vehicle-services-delivery-id`, `x-vehicle-services-body-sha256` and `x-vehicle-services-signature`. Clock tolerance is five minutes. Dedicated key IDs have inclusive start and exclusive expiry, with up to three overlapping keys. Keys and actors must differ from v1 and Platform. Never put keys in browser code.

Activation requires `CATCHMENT_V2_ENABLED`, `CATCHMENT_V2_CONTRACT_CONFIRMED` and `CATCHMENT_V2_EXTENDED_PROJECTION_CONFIRMED` all set to true, a separately provisioned organisation/site/actor, and a valid dedicated `CATCHMENT_V2_KEYS` secret keyring. Keys are JSON objects with id, secret, from and until. The actor needs current writable membership and separate `catchment.integration.submit`, `catchment.integration.read` and `catchment.integration.consent` grants. Invoice additionally requires `finance.invoice.read`. These settings are not supplied in production configuration.

An explicitly verified subject and vehicle reference must match a provisioned identity link to a verified canonical account and vehicle. Both evidence records must be accepted. Revocation blocks access and replay. Identity links are provisioned by a separately reviewed administrative process with evidence. The runtime can read but cannot create or alter them. Email matching is prohibited.

A UUID external request ID is stable across retries. Delivery UUID and exact body digest bind the atomic command receipt, mutation, event and outbox. A conflicting delivery or revision returns 409. A new revision is retained for staff review and invalidates earlier quote bindings for approval and dispatch. Retry the same delivery after a lost response, or use private subject-bound tracking. Do not automatically resubmit after an unknown outcome. Staff review the latest revision before producing a new quote.

Signed approval records consent intent against the current quote and payer. Staff independently verify payer evidence before dispatch. Callback does not authorize dispatch. Vehicle Services keeps production acceptance disabled pending identity, consent and hosted verification. The confirmed contract covers the consent workflow, expiry and supplementary disclosure. Evidence verification and hosted acceptance remain required before enabling acceptance. The invoice projection is private, issued-only, payer-bound, and limited to invoices whose sources all belong to the scoped catchment case.

## Operations and Finance

Management must approve the exact reference point, 40 km boundary, measurement method, boundary handling and operating terms. Local services require an in-area pickup. Local recovery requires both endpoints in area. The inbound exception requires a verified Accra account and agreed in-area destination. Outward and outside-to-outside journeys are excluded. Uncertain pins require review. Capacity is not eligibility and no 24-hour service is assumed.

Tariffs define approved GHS rates, billable legs, premium rules, payer scope, membership benefits, tax and rounding. Supersession retains historical snapshots. Quote and actual changes require independent approval. Dispatch checks current qualifications, equipment, availability, EV assessment and open holds. Completed approved actuals enter existing Finance source approval and invoice checks. Insurer referrals are explicitly account/vehicle scoped. Regional partner tables are informational and marketplace dispatch is disabled.

## Vehicle Services contract review

The proposed aligned review worktree is `/Users/pekay/Projects/raymond-gray-vehicle-services-disclosure-review`, based on Vehicle Services `fe43641`. The owner worktree and v1 are unchanged. Both sides use the same contract source and matching JSON Schema snapshots. The owner confirmed the versioned Vehicle Services contract on 2026-12-31. This confirmation does not authorize activation.

The staff quote command requires `payerKind` of `customer` or `insurer`. Customer payer identity must match the verified account or linked work order client. Insurer payer identity requires a separately authorised, active access for the same vehicle and an explicit request binding. Binding does not grant access or establish a payer agreement. Insurer membership offsets remain blocked pending an approved policy. Staff use the matching customer or insurer approval command. Revoked access prevents insurer approval.

The detailed result now includes `entitlement.status`, `coveredServices` and `excludedServices`. Null lists mean no membership was selected. Selected membership terms and exclusions come from verified records. The disclosure contains version 1, a SHA-256 digest, `customerMayAccept` and a reason. The digest binds the quote, revision, tariff, payer, item lines, legs, entitlement and safety review. A current reviewed customer quote is required for acceptance. Safety review checks current order, holds, qualifications and EV assessment. Acceptance records intent only. Staff independently verify payer evidence before operational approval and dispatch. A supplementary quote needs a new disclosure and decision.

The approval request now accepts a nullable quote ID and disclosure digest together. Acceptance requires both. Callback may omit both. An exact retry returns the original durable receipt after current identity and grant checks, even when the quote has changed. A fresh delivery with a stale disclosure is rejected. Vehicle Services forwards the original signed decision without a mutable tracking precheck and retains the pending delivery for retry. The production identity and acceptance seams remain closed.

### Customer OIDC contract required

The proposed dedicated confidential web client is for Vehicle Services customers only. Register nothing until the product owner and Auth approve the exact origin and callbacks. Proposed production origin is `https://vehicleservices.raymond-gray.org`. Proposed sign-in callback is `/api/auth/customer/oidc/callback` and logout callback is `/api/auth/customer/oidc/logout/callback` on that origin. These routes require implementation before registration. Allocate a distinct client ID and secret for each environment. Use the exact issuer `https://auth.raymond-gray.org/api/auth`, authorization code with PKCE S256, random single-use state and nonce, server-side code exchange and signed ID token validation for issuer, audience, time and nonce. Request `openid` and only additional approved profile scopes. Map the stable issuer/subject to an explicitly verified local customer and vehicle link. Use an opaque secure HttpOnly server-side session, defined expiry and revocation, CSRF protection and exact logout redirect. Reject unlinked or revoked accounts. Staff sessions, email matching and provider tokens cannot establish customer access.

The Auth owner must confirm the client ID, audience, exact redirects, scopes, session lifetime, revocation and logout behavior, secret custody and rotation, technical contact and review date. Hosted negative tests must cover wrong issuer/audience, nonce/state replay, PKCE mismatch, revoked links and session termination. No client, credentials or live links were created.
## Release prerequisites

Obtain management boundary and operating decisions, Finance tariff/tax/rounding and payer terms, authorised staff and technical grants, audited identity provisioning, provider/privacy approval and hosted cross-app tests. Confirm the Vehicle Services identity and durable consent implementations. Review migration ownership, backups, checksums, actual deployed ledger and restricted role grants. The 403 migration is transactional. Roll back an uncommitted migration with the transaction; after writes, disable new submission and retain all records. Do not drop accepted data. Existing production migration and Worker entry points deliberately do not activate this candidate.

Regenerate schemas using `apps/api/node_modules/.bin/tsx apps/api/scripts/generate-catchment-contract.ts`. See [verification](../verification/service-catchment-recovery-local.md).

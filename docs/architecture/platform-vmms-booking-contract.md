# Platform to VMMS booking contract

## Readiness

The VMMS intake and scoped tracking endpoints are implemented and tested locally. Production activation remains pending service identity provisioning, approved site mapping, secret distribution and a jointly verified deployment. Keep customer submission disabled until both sides pass the deployed contract checks. Verified customer pricing is unavailable until the billing workflow can supply issued, authorised records. No production credentials or grants are created by migrations.

## Ownership

The platform owns public bookings and RGV references. VMMS owns the service request and any subsequent work order. Reported identity, payer, vehicle and consent facts remain unverified. Intake never grants repair consent, technical clearance or payment authority. The platform must authenticate customer tracking using its own secret-signed, booking-bound token before calling VMMS. Never expose the service credential to a browser.

## Intake

`POST /api/v1/integrations/platform/vehicle-bookings`

Send HTTPS JSON with `payloadBase64`, containing the exact UTF-8 JSON bytes. The strict schema is exported as `platformBookingSchema` in `apps/api/src/platform-booking-envelope.ts`.

Required fields are `sourceSystem` (raymond-gray-platform), `bookingId` (1–160 characters), `bookingReference` (RGV followed by a hyphen and 5–12 digits), `revision` (positive integer), `serviceKind`, `concern`, and nullable `reportedContactName`, `reportedContactPhone`, `reportedVehicle`.

Service kinds are routine-service, repair, diagnostics, roadside, recovery, inspection, ev-hybrid, workshop and insurer-assessment. Optional nullable fields are reportedVin, reportedYear, reportedPowertrain, reportedMileageKm, reportedMobility, reportedSafetyRisks, reportedLocation, reportedPayer, reportedConsentReference and reportedConsentScope. Mobility is mobile, immobile or unknown. See the exported schema for exact limits.

The response contains `requestId`, `bookingReference`, `revision` and `outcome`. A created result uses HTTP 201. A replay returns the original outcome and request ID. A new delivery for the same revision returns already-applied. A changed body for the applied revision returns HTTP 409. Other revisions require review and do not overwrite the original facts. Non-routine and non-repair service kinds require review on initial intake. The platform must surface needs-review to staff.

The platform must persist the booking and delivery outbox atomically. Retry transient failures with the same delivery ID and exact payload, refreshing the timestamp and signature as needed. VMMS serialises by scoped source booking and commits the request, mapping, reported facts, delivery receipt, audit and outbox together. A reused delivery ID with different content conflicts.

## Tracking

`POST /api/v1/integrations/platform/vehicle-bookings/tracking`

Use the same signed envelope with a JSON payload containing only `bookingId` and `bookingReference`. Both must match the scoped mapping. The response contains `bookingReference`, `status` (open, converted or closed), `version` (positive request version) and `pricing` with `state: unavailable`. Status describes the service request only. Converted does not mean repaired or released. The platform must map these states to public wording and must not infer technical release or a price. This is a read-only, repeatable query. It does not deliver asynchronous updates. The customer-facing platform response must omit internal identifiers and private data.

## Authentication

Both routes require these headers

- `x-platform-key-id`
- `x-platform-timestamp` as ISO timestamp with offset
- `x-platform-delivery-id` as UUID
- `x-platform-body-sha256` as lowercase SHA-256 hex of the decoded payload
- `x-platform-signature` as lowercase HMAC-SHA-256 hex

Sign the UTF-8 string formed by joining uppercase method, exact path, timestamp, delivery UUID and body digest with newline characters. The server permits five minutes of clock skew. Use TLS and do not log secrets or payloads. A signature is bound to its route. The implementation currently supports one configured key at a time. Coordinate key rotation before changing it.

## Provisioning and launch

Set the following server-only configuration in the approved deployment environment

- `PLATFORM_BOOKING_KEY_ID`
- `PLATFORM_BOOKING_HMAC_SECRET` with at least 32 characters
- `PLATFORM_BOOKING_ORGANISATION_ID`
- `PLATFORM_BOOKING_SITE_ID`
- `PLATFORM_BOOKING_ACTOR_ID`

Provision a dedicated service actor with current writable membership at the mapped site and separately approved current grants `platform.booking.intake` and `platform.booking.tracking`. The server checks these at action time. Do not grant technical, release or financial authority to the integration actor. Exchange the secret through an approved secret store. Missing settings keep the routes closed.

Apply reviewed migrations through 211 in an isolated test database first. Confirm site ownership, grant approval and exact deployment URLs before enabling production. Verify signed intake and replay, conflicting content, invalid signature, cross-site denial, signed tracking, absent pricing and platform customer-token access controls against the deployed services. The platform must retain failed deliveries and allow authorised staff to review them. The VMMS transfer review view shows authenticated transfers requiring review.

## Verification

`npm test` in apps/api with disposable PostgreSQL migration and runtime URLs covers concurrent intake replay, persisted reported facts, grant denial, scoped tracking, signed HTTP intake and tracking, replay and tampering. `platform-booking-envelope.test.ts` covers path, body, timestamp and delivery binding. Production provisioning, deployed end-to-end checks, asynchronous status delivery and verified price publication remain open.

## Failed platform deliveries

VMMS can list authenticated deliveries it received through its staff transfer view. It cannot see a platform delivery that never reached VMMS. The platform must expose its own scoped, authorised operational read interface for failed outbox entries before VMMS can show those failures. The proposed read response should contain only booking reference, source revision, delivery state, last attempt time and a safe failure category. Require a separate service credential and site mapping, staff access checks, pagination and audit. The platform team must confirm the endpoint and schema before implementation. No platform read endpoint is claimed as deployed.

## Structured reported preferences

Migration 258 preserves optional nullable fields in the initial immutable intake facts row. They remain unverified reports.

- `reportedServicePackage` is A1, A2, B1 or B2.
- `reportedAttendance` is text up to 160 characters.
- `reportedRecoveryRequested` and `reportedDiagnosticEquipmentRequested` are booleans.
- `reportedRecoveryDestination` and `reportedPayerName` are text up to 500 characters.
- `reportedPayerType` and `reportedIncidentType` are text up to 80 characters.
- `reportedClaimReference` is text up to 160 characters.
- `reportedPreferredDate` is an ISO date and `reportedPreferredTime` is local HH:mm. The platform must agree the site time zone before treating the preference as an appointment.

The strict envelope schema is the source of exact validation limits. Omitted fields remain null. Replays preserve the original request and facts.

## Current pricing and archive additions

The signed `POST /api/v1/integrations/platform/vehicle-bookings/pricing` accepts the JSON body `{}` in the same authenticated envelope. It returns `{ available, rates }`. Each rate includes `versionId`, `service`, `currency`, `attendanceMinor`, `includedMinutes`, `hourlyMinor`, `diagnosticMinor`, `effectiveFrom` and nullable `effectiveUntil`. Amounts are decimal strings in minor units. Only independently approved, explicitly published and currently effective rates are returned. These are base tariffs, not authorised customer quotations. An empty rate list is unavailable.

Provision the integration actor with the additional current `platform.pricing.read` grant. The platform exposes `GET /api/vehicle-bookings/pricing` and fails closed when no approved rates or credentials are available. Tracking continues to report request state only and does not assert technical release or payment.

Historical imports use a separate reviewed archive. See [Historical platform vehicle archive](legacy-vehicle-archive.md). Migrations through 361 are additive and require an approved release process. No production provisioning or deployment is implied by local tests.

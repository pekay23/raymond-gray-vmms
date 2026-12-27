# Vehicle Services direct contract

VMMS owns the service request and its generated RGVS reference. Vehicle Services supplies a stable bookingId for each client request and retains the exact signed payload and delivery ID for retries. Reported contact, vehicle, consent and safety facts remain unverified. A request does not authorise work.

## Private endpoints

| POST path | Current grant | Response |
| --- | --- | --- |
| `/api/v1/integrations/vehicle-services/requests` | `vehicle-services.booking.intake` | Request ID, RGVS reference, revision and outcome |
| `/api/v1/integrations/vehicle-services/requests/tracking` | `vehicle-services.booking.tracking` | Reference, request status, version and unavailable quotation |
| `/api/v1/integrations/vehicle-services/requests/pricing` | `vehicle-services.pricing.read` | Currently effective, independently approved, explicitly public base tariffs or an empty unavailable result |

Use the strict schemas in `apps/api/src/vehicle-services-booking-contract.ts`. Pricing accepts only an empty JSON object. Base tariffs are not a quotation or permission to charge. Tracking requires both booking ID and reference and does not establish technical release.

Send a JSON envelope containing base64 of the exact UTF-8 payload as `payloadBase64`. Sign the method, exact path, timestamp, delivery UUID and SHA-256 body digest joined with newlines using HMAC-SHA-256. Send the `x-vehicle-services-key-id`, `x-vehicle-services-timestamp`, `x-vehicle-services-delivery-id`, `x-vehicle-services-body-sha256` and `x-vehicle-services-signature` headers. Timestamps allow five minutes of skew. Refresh the timestamp and signature on retry while preserving the delivery ID and payload.

Configure a dedicated server identity, secret and mapped organisation/site using the `VEHICLE_SERVICES_INTAKE_*` settings. Grant intake, tracking and pricing separately. The actor must have active site membership. Never expose credentials to the browser. The legacy platform identity remains separate and its redirect and authorised archive access require independent deployment review.

Migration 380 extends only the public tariff read capability. It creates no grants, rates or approvals. Production deployment requires a reviewed migration and compatible release. Joint hosted testing and activation remain pending.

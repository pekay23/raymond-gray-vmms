# Local-only private Vehicle Services binding proof

Reviewed VMMS verification baseline: `102eb798c648c4e35af8a462fb272aa8ca021ea9`. This proof does **not** wire any export, binding, config or route into the actual production/staging Worker; the recovered production default API/browser source and exact 107-migration gate remain unchanged.

## Proposed private transport contract

Cloudflare [Service Bindings with named WorkerEntrypoint exports](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/rpc/) are supported without public URLs. A separately reviewed future caller binding may use `VMMS_VEHICLE_SERVICES_API` → private named entrypoint `VehicleServicesPrivate`, virtual HTTPS origin `https://vmms-vehicle-services.internal` (not public DNS), exact POST paths:

- `/api/v1/integrations/vehicle-services/requests`
- `/api/v1/integrations/vehicle-services/requests/tracking`

VMMS-owned reference generation (native 24d7c735c48d12ca937248a83a6d70c017056285, Samuel selected Option 2): intake omits and strictly rejects caller-supplied bookingReference. VMMS returns RGVS + 12 decimal digits; persist that result, never generate it in Vehicle Services. Tracking uses exact booking ID and returned reference; uniqueness is tenant scoped. A collision returns 409, preserving the existing booking and stable request ID. No customer entitlement can be inferred from the reference.

Only JSON `payloadBase64` and standard content type plus five existing `x-vehicle-services-{key-id,timestamp,delivery-id,body-sha256,signature}` fields are forwarded. The existing HMAC/body/method/path/timestamp validation and independent configured identity, current membership and grants apply. No browser cookie, bearer, edge token, client IP or Platform identity is passed. No pricing, other routes, arbitrary URL or public proxy. Service binding possession is not the sole authentication or customer entitlement; the Vehicle Services facade must independently verify booking-bound entitlement before reading status. Pricing remains unavailable.

The proof fixture is intentionally test-only, with disabled Wrangler variables, no public previews or real resources, no live secrets, separate synthetic identity/key and restricted synthetic `vmms_cf_runtime`. It imports the exact recovered default API and browser modules without production edits. The workflow verifies two independently scoped synthetic identities in real multi-Worker local Workerd + disposable PG18: signed create/retry and conflict, scoped redacted tracking, cross-tenant denial, missing grant, unknown booking, wrong source/scope, forged/invalid/expired/no signature, body/path mismatch, wrong origin, method, query and non-route, disabled named entrypoint and existing default API/browser ingress denied. Exactly four tenant-scoped requests/receipts/events persist, including two independently scoped records with the same stable booking ID and returned reference, plus one winner of a genuine concurrent reference collision; the other returns 409. Both the direct transaction fixture and named Workerd fixture verify collision and retry behavior. The checked ACL fixture is only the prior synthetic 107→170 direct-grant delta, not a production migration.

Run only after the guarded direct synthetic fixture in the verification workflow:
`VMMS_PRIVATE_VS_PROOF_RUN=1 node --import tsx test/fixtures/run-private-vs-proof.mts` from apps/api. The runner validates a loopback disposable owner URL, creates a unique local child DB and restricted role, performs a disabled synthetic dry-run bundle (no deployment), then invokes the local Workerd proof; it drops only its own child DB/role and temporary bundle. No live database may be supplied.

## Remaining release decisions

No deployment approval is implied: exact current stage/web artifact provenance, PostgreSQL17 parity, approved isolated stage schema/least-privilege and rollback rehearsal, existing 107 gate reconciliation, actual private binding/identity provisioning and customer entitlement/queue acceptance, and separately approved stage and production cutover remain outstanding. Evidence, payroll/tax activation, public intake and pricing remain closed. No production flags changed.

Optional email contract: reportedContactEmail (flat, optional/nullable, trimmed, standard email validation, max 254 characters, case preserved; blank strings invalid). Synthetic direct and named Workerd proofs exercise omitted, valid, null, invalid/overlength and changed-email retry; existing tenant-RLS reported_facts holds it without schema/ACL expansion and it is absent from intake/tracking responses, events, outbox and fixture log output. No email send or actual customer data.

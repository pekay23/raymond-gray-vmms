# Catchment candidate verification

The isolated VMMS worktree is `/Users/pekay/Projects/raymond-gray-vmms-catchment-v2`, based on main `c0bb3c1aa7e77aa5d25c67e62da9bbf99d418dce`. The aligned Vehicle Services disclosure review worktree is recorded in the [integration handoff](../integrations/service-catchment-recovery.md).

## Local evidence

- Synthetic PostgreSQL 18 catchment tests passed, including signed requests, path and clock rejection, replay, consent conflict, scoped tracking, revocation, staff revision review, stale quote blocking, EV holds, dispatch, reconciliation and Finance handoff.
- The aligned Vehicle Services gateway was exercised against VMMS Fastify with injected transport. Submission, private tracking, callback, acceptance and replay after revision passed. Customer/insurer payer separation, revoked access, stale disclosure and membership exclusions were checked. Production acceptance remains blocked.
- The full VMMS API suite passed 304 tests with 2 skips. The skipped integrations require external fixtures. The web suite passed 79 tests. API and web TypeScript checks passed. The mocked mobile browser smoke test passed.
- A disposable PostgreSQL 18 database proved the complete 196-file ledger, SQL checksums, rollback of 401, upgrade through the real non-production migration runner, restricted runtime ACLs, forced RLS, and Workerd health/session, ledger-drift rejection, disabled and enabled synthetic signed v2 requests, replay, cross-subject denial and revocation. Wrangler dry-run built the separate candidate. No hosted Worker or database was contacted.
- The aligned Vehicle Services candidate passed 10 contract tests, TypeScript and synthetic Chrome desktop and mobile journeys. Hosted identity linking, durable consent, live providers and authenticated UAT remain unverified.

## Reproduction

The PostgreSQL test requires `CATCHMENT_TEST_OWNER_URL` and `CATCHMENT_TEST_RUNTIME_URL` on a disposable loopback instance named synthetic. Run `apps/api/node_modules/.bin/tsx --test apps/api/test/service-catchment-{policy,postgres}.test.ts`. Set `VMMS_VEHICLE_SERVICES_CANDIDATE` to `/Users/pekay/Projects/raymond-gray-vehicle-services-disclosure-review` and `VMMS_VS_EXTENDED=true` for the cross-app test.

The ledger proof requires an empty disposable loopback database named raymond_gray_vmms, precreated restricted vmms_runtime and vmms_cf_runtime roles, `VMMS_CATCHMENT_DISPOSABLE=yes`, `VMMS_CATCHMENT_PROOF_URL`, `VMMS_MINIFLARE_PACKAGE` and `VMMS_CATCHMENT_WORKER_BUNDLE`. Run `apps/api/node_modules/.bin/tsx scripts/catchment-ledger-workerd-proof.mjs`. It creates and migrates tables in that empty database. Never point it at a shared instance.

## Remaining gates

The proposed extended contract requires explicit Vehicle Services acceptance and customer journey integration. Trusted identity provisioning and durable consent are not implemented in the Vehicle Services production seam. Management and Finance approvals, safety grants, provider review, hosted privacy and replay checks, and staffed UAT remain pending. No push, deployment, production data change or activation occurred.

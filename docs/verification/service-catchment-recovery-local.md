# Catchment candidate verification

The isolated VMMS worktree is `/Users/pekay/Projects/raymond-gray-vmms-catchment-v2`, based on main `c0bb3c1aa7e77aa5d25c67e62da9bbf99d418dce`. The Vehicle Services contract-only review worktree is recorded in the [integration handoff](../integrations/service-catchment-recovery.md).

## Local evidence

- Synthetic PostgreSQL 18 catchment tests passed, including signed requests, path and clock rejection, replay, consent conflict, scoped tracking, revocation, staff revision review, stale quote blocking, EV holds, dispatch, reconciliation and Finance handoff.
- The actual Vehicle Services gateway in the contract-only candidate was exercised against the VMMS Fastify instance using injected transport. Submission, private tracking and callback passed. Acceptance remains blocked. The original strict gateway rejects the extended result as expected.
- The full VMMS API suite passed 304 tests with 2 skips. The skipped integrations require external fixtures. The web suite passed 79 tests. API and web TypeScript checks passed. The mocked mobile browser smoke test passed.
- A disposable PostgreSQL 18 database proved the complete 196-file ledger, SQL checksums, rollback of 401, upgrade through the real non-production migration runner, restricted runtime ACLs, forced RLS, and Workerd health/session and ledger-drift rejection. Wrangler dry-run built the separate candidate. No hosted Worker or database was contacted.
- The Vehicle Services contract-only tests passed 6 tests. Hosted identity linking, durable consent, customer UI integration, live providers and authenticated UAT remain unverified.

## Reproduction

The PostgreSQL test requires `CATCHMENT_TEST_OWNER_URL` and `CATCHMENT_TEST_RUNTIME_URL` on a disposable loopback instance named synthetic. Run `apps/api/node_modules/.bin/tsx --test apps/api/test/service-catchment-{policy,postgres}.test.ts`. Set `VMMS_VEHICLE_SERVICES_CANDIDATE` to the contract review worktree and `VMMS_VS_EXTENDED=true` for the cross-app test.

The ledger proof requires an empty disposable loopback database named raymond_gray_vmms, precreated restricted vmms_runtime and vmms_cf_runtime roles, `VMMS_CATCHMENT_DISPOSABLE=yes`, `VMMS_CATCHMENT_PROOF_URL`, `VMMS_MINIFLARE_PACKAGE` and `VMMS_CATCHMENT_WORKER_BUNDLE`. Run `apps/api/node_modules/.bin/tsx scripts/catchment-ledger-workerd-proof.mjs`. It creates and migrates tables in that empty database. Never point it at a shared instance.

## Remaining gates

The proposed extended contract requires explicit Vehicle Services acceptance and customer journey integration. Trusted identity provisioning and durable consent are not implemented in the Vehicle Services production seam. Management and Finance approvals, safety grants, provider review, hosted privacy and replay checks, and staffed UAT remain pending. No push, deployment, production data change or activation occurred.

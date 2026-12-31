# Catchment candidate verification

The isolated VMMS worktree is `/Users/pekay/Projects/raymond-gray-vmms-catchment-v2`, based on main `e79240c369054a23d562e5861691ba72bd95826a` after merging the reviewed MFA changes. The catchment work originated at `c0bb3c1`. The aligned Vehicle Services disclosure review worktree is recorded in the [integration handoff](../integrations/service-catchment-recovery.md).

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

The owner confirmed the extended Vehicle Services contract on 2026-12-31. The synthetic customer journey passed. Trusted identity provisioning and durable consent are not implemented in the Vehicle Services production seam. Management and Finance approvals, safety grants, provider review, hosted privacy and replay checks, and staffed UAT remain pending. No push, deployment, production data change or activation occurred.


## Disclosure review handoff

- VMMS branch `codex/vmms-catchment-v2-20261231` merged main at `419e704` after local commit `a2b5b4c`. The migration remains 401 and the ledger contains 196 files.
- Vehicle Services review branch `codex/catchment-v2-disclosure-review` is locally committed at `f6e78fa` in `/Users/pekay/Projects/raymond-gray-vehicle-services-disclosure-review`. The owner candidate at `fe43641` was untouched.
- The local Worker proof passed with both feature states, the exact migration ledger and restricted runtime role. Enabled requests used synthetic keys and identities. This does not establish hosted compatibility.
- The full post-merge VMMS suite passed 304 API tests with 2 skips and 79 web tests. The focused PostgreSQL and policy suite passed 9 tests without skips. The synthetic mobile staff browser check passed, including insurer payer binding.
- VMMS build and TypeScript passed. Vehicle Services Next build, TypeScript, ten contract tests and synthetic Chrome desktop/mobile journeys passed. An initial Next build with a symlinked dependency tree failed to resolve Next within the worktree. Installing the frozen lockfile locally resolved it.
- The dedicated customer OIDC client, explicit identity provisioning, durable consent ownership, approved policy and Finance terms, operational grants, provider review and hosted acceptance remain external gates. No deployment, push or production mutation occurred.

## Integrated ledger

The integrated candidate renumbers the catchment migration to 403 after staff migrations 401 and 402. Earlier 401-only evidence refers to the isolated catchment branch. The integrated proof must be rerun before release.

## Integrated staff and catchment candidate

The integration uses 401 for staff invitations, 402 for scoped staff realm
revocation, and 403 for catchment. Disposable PostgreSQL 18 and Workerd passed
the 198-migration checksum/rollback proof, restricted grants, exact bridge
prefixes, strict health and synthetic signed v2 requests. The API suite passed
308 tests with three skipped and the web suite passed 83 tests. TypeScript
and repository lint passed.

The private employee staging receiver passed a separate Workerd and PostgreSQL
proof with signed EdDSA tokens, exact route and audience checks, authoritative
membership lookup, replay and regrant. A synthetic cross-application test used
the actual Better Auth signing and status implementation. The staging
receiver was deployed with its gate disabled. Staging migration 402 was
applied only to the isolated synthetic employee database. The hosted scoped
revocation proof and retirement remain pending.

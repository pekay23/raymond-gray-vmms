# Employee invitation isolated pilot

The VMMS account request remains site-scoped. An Operator approves verified enrollment. A separate Head or System Administrator places a Head role. The invitation service never grants VMMS roles or technical, financial or safety authority.

## Staging boundaries

The private `raymond-gray-vmms-employee-stage` Worker has no public route or preview URL. Its default configuration disables execution and has no cron triggers. The dedicated Hyperdrive connects only to `raymond_gray_vmms_employee_stage` with `vmms_employee_stage_worker`. The worker checks the database, role restrictions and complete migration name ledger before claiming work. The bootstrap checks all SHA-256 migration checksums. Worker access is limited to the queue functions and migration ledger. The worker cannot inherit or assume the shared worker role.

The Auth service binding targets `raymond-gray-auth-staging`. Its client credentials are scoped to `employee.invitations` and the exact invitation resource. Secret bindings are `VMMS_EMPLOYEE_STAGE_CLIENT_SECRET` and `AUTH_STAGING_ACCESS_TOKEN`. Never log their values. The distinct public OIDC pilot client is `rg-vmms-employee-pilot-oidc-v1` and uses the approved localhost HTTPS callback and logout callback. The production VMMS confidential OIDC configuration is unchanged.

## Pilot procedure

Use only synthetic `.test` identities and the dedicated staging database. Run the local disposable Workerd and PostgreSQL proof before a hosted window. The staging bootstrap scripts require explicit environment guards and must never be run on a business database. The pilot script requires protected local connection files and creates a synthetic site and two separate actors. Its commands check replay, conflict and scope. Do not put connection strings in source or logs.

Generate a bounded window with `VMMS_EMPLOYEE_STAGE_WINDOW=approved-synthetic-only node scripts/employee-stage-window.mjs`. Review the generated configuration, then deploy only to the named private staging Worker with Wrangler. The worker stops executing at the configured deadline. Re-deploy `apps/api/wrangler.employee-stage.jsonc` after the proof to disable execution and remove cron triggers. Delete the generated local configuration. Verify bindings, trigger state and route absence. Preserve audit records and coordinate Auth pilot credential revocation and pending invitation reconciliation with the Auth owner.

## Gates

Hosted staging proof and independent review are required before merging. Production activation needs its own approval and production identity, access, migration and rollback review. Staging approval does not grant production access.

## Evidence

- The isolated staging database applied all 196 migrations through 401. Every file checksum was checked. The worker login has insert-only access to the pilot reservation and restricted queue function execution, with no direct queue reads or inherited worker role.
- Private Worker version `7e4a9f3e-4755-4189-831c-22f38415f4ba` completed the synthetic password, TOTP and consent claim against the Auth staging adapter. VMMS observed the verified subject. Operator activation and independent System Administrator Head placement passed. No Operator, Finance or safety grant was made to the target.
- A separate synthetic request completed cancellation. Another completed one resend and cancellation, each with one attempt. Replay, changed payload, cross-site access and premature activation were denied or handled idempotently.
- Worker version `9d748313-51b7-4adb-92a5-b28e14d70a1e` disabled the gate. The schedule list was empty and both public subdomains and previews were disabled. Auth credential and fixture retirement is coordinated separately.
- Local PostgreSQL 18 and Workerd passed the service binding and one-shot reservation proof. The TOTP helper matches the RFC 6238 SHA-1 vector. The PostgreSQL 17 production Workerd proof passed against the unchanged 195-file production ledger, including drift rejection. The full API suite passed 297 tests with two skips, and the web suite passed 79 tests. The focused account integration test also passed after the legacy-schema fallback was added.
- The hosted fixture uses a seeded synthetic Google link and actual password/TOTP authentication. The Google callback was verified with signed local synthetic provider data, so hosted Google OAuth remains unverified. The public OIDC callback and independent Auth realm approval require separate evidence.

The local 401 migration is excluded from the frozen production 400 release. Enabling invitation actions on a production database requires a separately reviewed migration and worker configuration.
The separate catchment candidate also reserves 401. Reconcile its migration number, checksums and bridge ledgers against the actual merged main before integration.

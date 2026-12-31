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

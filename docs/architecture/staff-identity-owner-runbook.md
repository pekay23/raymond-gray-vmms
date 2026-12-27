# Staff identity onboarding and offboarding

## Normal onboarding

1. A writable, recently MFA-authenticated Operator requests a staff account for the intended site. A System Administrator may request a Head account. Verify the recipient and requested access through the owner's approved process before submitting.
2. The separately deployed provisioning worker calls the private shared Auth service using its dedicated short-lived service credential. The operation UUID is the idempotency key. Pending delivery does not create access. Review ambiguous, expired or conflicting operations with the shared Auth owner. Shared Auth controls expiry and its one-resend limit.
3. After the recipient completes enrollment, the worker records the provider's issuer and subject against the original operation. An Operator reviews the request and explicitly activates the scoped membership with a reason and current revision. Email is never a linking key. A collision requires owner review.
4. Head and System Administrator assign permitted roles to other staff. They cannot elevate themselves or place an Operator. Role placement does not grant technical, inspection, release or financial authority. Obtain independently signed, scoped grants for those actions.

## Offboarding

An Operator suspends ordinary site access with a reason and current revision. Existing VMMS sessions are revoked. Review and end role placements and independently revoke outstanding grants through their owning processes. Protected System Administrator and Operator identities require deployment-owner recovery. Disabling a VMMS membership does not disable the central shared Auth identity.

## Controlled bootstrap, unlink and recovery

The deployment owner uses `apps/api/scripts/staff-identity-owner-action.ts` manually. This is not a public API. Use a privileged, direct database connection and a private mode-0600 JSON action file containing `action` and a fresh signed ID token for the configured VMMS audience. Obtain the token through the approved shared Auth flow with recent MFA. Never put tokens, credentials or the action file in source control, logs or tickets. The action includes a new UUID, organisation and site UUIDs, and a non-secret evidence reference.

Bootstrap the Operator and then a different Head with `bootstrap-operator` and `bootstrap-head`, each using the intended person's verified token and display name. Each action is one-time per site. The owner's approval must match `approve:<operationId>:<action>` in `VMMS_IDENTITY_OWNER_APPROVAL`. This approval string records deliberate invocation and does not replace the owner's change approval.

For `unlink-identity`, supply the target staff UUID and the deployment owner's verified MFA token. This removes the configured issuer link, suspends the single-site membership and revokes sessions. For `recover-identity`, supply the target staff UUID and the new person's verified token. A linked identity collision is rejected. Access stays at its current state unless the owner explicitly supplies `restoreAccess: true` after review. Recovery preserves roles and grants and revokes sessions. Multi-site accounts require separate design and owner review.

Required environment variables are `VMMS_IDENTITY_ACTION_FILE`, `VMMS_IDENTITY_OWNER_DATABASE_URL`, `VMMS_IDENTITY_ISSUER`, `VMMS_IDENTITY_CLIENT_ID`, `VMMS_IDENTITY_JWKS_URL` and `VMMS_IDENTITY_OWNER_APPROVAL`. Production additionally checks the canonical issuer, client and direct Neon database target and `VMMS_MIGRATION_BRANCH_ID`. The script records an immutable database-principal and evidence audit. Keep the file only for the approved ceremony and securely remove it afterwards. Verify the resulting membership, audit and session revocation with the owner. No production action is authorized by this runbook.

## Provisioning worker

Run `bun run --filter @vmms/api staff:worker` only in an approved isolated worker environment. Configure `VMMS_PROVISIONING_WORKER_ENABLED=true`, `VMMS_PROVISIONING_DATABASE_URL` with a restricted login that is a member of `vmms_staff_account_worker`, `VMMS_PROVISIONING_AUTH_ORIGIN`, `VMMS_PROVISIONING_TOKEN_URL`, `VMMS_PROVISIONING_CLIENT_ID`, `VMMS_PROVISIONING_CLIENT_SECRET` and `OIDC_ISSUER`. Use the dedicated service audience and permission, HTTPS, secret rotation and the approved private network route. Never give the worker application table access or identity-provider administrator credentials. Production sender, recipient verification, support, credential and deployment approvals remain required.

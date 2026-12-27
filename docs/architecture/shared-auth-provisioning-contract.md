# VMMS shared Auth provisioning contract

The local VMMS implementation uses the private shared Auth invitation and status API. The staging Auth service and VMMS worker remain separately deployed. Production credentials, delivery and rollout require owner approval. See the [owner runbook](staff-identity-owner-runbook.md).

## Service boundary

The dedicated worker obtains a short-lived client-credentials token over HTTPS. The Auth service must enforce its exact audience, permission and service principal. The worker calls `POST /internal/v1/vmms/invitations` with the VMMS request UUID as the idempotency key and operation ID, then reads `GET /internal/v1/vmms/invitations/{operationId}`. A repeated operation must retain its original target. Email is a delivery destination only.

The response contains the operation ID, state, expiry, resend count and, only after enrollment, the provider issuer and subject. VMMS checks the operation ID and configured issuer. A pending or uncertain delivery remains pending. Conflicts, expiry and failure require review. The worker never receives passwords, action links, provider administrator credentials or VMMS authority grants.

## Local lifecycle

An Operator queues an audited request. A System Administrator may request a Head account. The worker reconciles enrollment without activating access. An Operator explicitly activates the verified site membership with a reason, current revision and idempotency key. Identity uniqueness is enforced in PostgreSQL. Role placement and signed authority remain separate. Authentication alone and matching email never link an account.

The provider owns the 24-hour action expiry and at most one resend approved for staging. VMMS does not send a resend automatically. Refer uncertain delivery to the shared Auth owner. Owner-controlled bootstrap, unlink and recovery are separate from the public API.

## Production gates

The identity and deployment owners must approve the private network route, service credential and rotation, sender and message, verified recipient process, support and retention, bootstrap and recovery evidence, and the exact release and migration. No production worker, account, invitation or provider setting was changed by the local proof.

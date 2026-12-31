# Employee invitation v1 synthetic verification

The VMMS worker uses the role-free private Auth invitation contract. Create sends operationId, email and displayName to POST /internal/v1/vmms/invitations with the operation ID as Idempotency-Key. GET /internal/v1/vmms/invitations/{operationId} reads status. Explicit resend and cancel use POST on the corresponding suffix with a distinct action UUID. Reuse that UUID for a lost response. No automatic resend is performed.

The client checks the operation ID, exact issuer, subject presence only for enrolled status, expiry format and resend count. Delivery uncertainty is reconciled through status. Cancellation is terminal and cannot activate access. Enrollment does not assign roles.

An Operator explicitly activates site membership after verified enrollment. The Head request remains visible during review. Role placement is a separate MFA-protected management command. Operator authority remains separate. The initial protected bootstrap remains an owner-controlled action.

Verification used the Auth isolated Fastify/PGlite implementation with injected synthetic service verification, delivery and verified session. Create, replay, changed-body conflict, resend replay, claim, identity and cancel passed. The disposable PostgreSQL 18 P03 test passed for a requested Head, including non-Operator denial, issuer/subject binding, no automatic role placement and activation replay. The standalone contract test and API/web typechecks passed.

No live invitations, credentials, deployment or production changes were made. Auth still requires supported client-credentials issuance, trusted Better Auth session integration, durable delivery outbox and protected staging review. Worker enablement and real delivery require separate approval.

## Durable actions

POST /api/v1/sites/{siteId}/staff/account-provisioning-requests/{requestId}/invitation-action accepts action (resend or cancel), expectedVersion and reason. It requires a CSRF token, recent MFA, writable site membership, Operator authority and an Idempotency-Key UUID. The command atomically records the action, audit event, receipt and outbox item. The worker reuses the stored action UUID for transport retries. It permits one resend and one pending action per request. Unknown or exhausted results require manual review. A cancelled invitation cannot activate membership.

Migration 401_staff_invitation_actions.sql adds the restricted queue and security-definer worker functions. The runtime cannot claim work and the worker cannot read the queue directly. The Operator UI shows action status and polls outstanding requests. Role placement remains a separate MFA-protected management command.

Disposable PostgreSQL 18 P03 verified CSRF and non-Operator denial, idempotent replay, duplicate rejection, lost-response retry with the same action ID, successful resend, cancellation and denied activation. The mobile synthetic browser check passed. API and web typechecks passed.

Migration 401 conflicts with the separate catchment candidate's migration 401. Reconcile numbering against the actual release ledger before integration and rerun full migration and rollback checks. No production changes or live invitations were made.

The full foundation suite passed 109 of 109 tests against disposable PostgreSQL 18. The browser proof is scripts/staff-invitation-action-browser.mjs. Hosted worker execution and real Auth delivery remain unverified.

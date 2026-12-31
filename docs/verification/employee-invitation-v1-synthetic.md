# Employee invitation v1 synthetic verification

The VMMS worker uses the role-free private Auth invitation contract. Create sends operationId, email and displayName to POST /internal/v1/vmms/invitations with the operation ID as Idempotency-Key. GET /internal/v1/vmms/invitations/{operationId} reads status. Explicit resend and cancel use POST on the corresponding suffix with a distinct action UUID. Reuse that UUID for a lost response. No automatic resend is performed.

The client checks the operation ID, exact issuer, subject presence only for enrolled status, expiry format and resend count. Delivery uncertainty is reconciled through status. Cancellation is terminal and cannot activate access. Enrollment does not assign roles.

An Operator explicitly activates site membership after verified enrollment. The Head request remains visible during review. Role placement is a separate MFA-protected management command. Operator authority remains separate. The initial protected bootstrap remains an owner-controlled action.

Verification used the Auth isolated Fastify/PGlite implementation with injected synthetic service verification, delivery and verified session. Create, replay, changed-body conflict, resend replay, claim, identity and cancel passed. The disposable PostgreSQL 18 P03 test passed for a requested Head, including non-Operator denial, issuer/subject binding, no automatic role placement and activation replay. The standalone contract test and API/web typechecks passed.

No live invitations, credentials, deployment or production changes were made. Auth still requires supported client-credentials issuance, trusted Better Auth session integration, durable delivery outbox and protected staging review. Worker enablement and real delivery require separate approval.

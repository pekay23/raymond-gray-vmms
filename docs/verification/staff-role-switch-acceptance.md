# Staff role switching and production acceptance proposal

## Current implementation

The optional staging-only switch is off by default and requires one configured site and one designated test user. Configuration rejects production activation. The test user must have active writable site membership and exactly one active Head or System Administrator placement. An independent System Administrator with recent MFA changes the placement. The server rejects self changes, stale revisions, active reporting lines and removal of the last Head. Changes retain role history, audit, receipts and outbox records atomically.

GET and POST /api/v1/sites/:siteId/staff/test-role-switch use the configured target. POST requires CSRF, an idempotency key and fresh MFA. Its body is expectedPlacementId, expectedVersion, toRole (head-service-centre or system-administrator), and reason. The response contains staffUserId, displayName, placementId, revision and roleCode. A switch invalidates existing access to that site for the target. Fresh sign-in is required. Other sites and other people’s sessions remain independent. No technical, safety, financial, Operator or other grants are created.

Migration 404 adds the narrow site access invalidation function. It is unapproved for production. Staging configuration uses VMMS_STAFF_ROLE_SWITCH_ENABLED, VMMS_STAFF_ROLE_SWITCH_SITE_ID and VMMS_STAFF_ROLE_SWITCH_TEST_USER_ID. These values do not establish identity or authority. Before activation, verify synthetic identity, site and independent administrator approvals and ensure an existing Head remains.

## Finite production acceptance proposal

Obtain separate approval for the exact release, production migration, isolated test organisation/site, named synthetic identities and cleanup before execution. Production role switching remains disabled. Use ordinary independently approved role placements for production acceptance. Do not create unrestricted or reusable test administrators.

1. Record the approved release SHA, backup/restore checkpoint, current migration ledger, test identifiers and expiry. Prepare explicitly labelled synthetic site, two separately authenticated restricted management identities, test Head, vehicles, service requests and bookings. Use distinct browser profiles or devices and fresh MFA. No real customer or employee records.
2. Independently approve site membership and Head placement. Verify denied access before approval, Head functions within the site, denial of Operator, finance and safety actions without separate grants, cross-site denial, and concurrent sessions on desktop and mobile.
3. Independently end and place management roles using the approved ordinary workflow. Verify the affected site session loses access immediately, fresh sign-in is required, unrelated sessions remain usable, and audit records preserve both changes. Verify self elevation and stale/replayed requests cannot add authority.
4. Exercise synthetic catchment requests only with separately approved policy and tariffs, or verify the unconfigured denial. Avoid external notifications, payroll, payment and invoice posting, safety authorizations and real bookings.
5. Stop on unexpected scope, authorization, cost or audit behavior. Disable test access, revoke test sessions, reconcile pending outbox entries and retain the audit trail. Remove or archive only approved synthetic records under the approved retention plan. Restore the prior release if needed using the reviewed rollback procedure.

Real Head onboarding and any email to Mr Parkes require separate verified recipient, site membership and independent appointment approval. No email or production identity has been created by this work.

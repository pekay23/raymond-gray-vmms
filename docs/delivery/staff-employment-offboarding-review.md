# Staff employment-end access review

Local review candidate based on 60ab842. Migration 405 is reserved in this candidate pending integration coordination. No production release or migration is authorised by this document.

## Behaviour

The site Operator needs a current HR record-read grant to see the minimal queue. A separate HR approver must have approved the latest profile, and its employment end must have passed in the site's time zone. Protected Operator and system-administrator accounts and the acting user are excluded. The existing recent-MFA command boundary, version check, audit, receipt and outbox remain in use.

The new database entry points check scope and authority again. Employment-end suspension changes only the selected site's membership and access cutoff. Other site sessions remain valid. The general security suspension path is unchanged and does not require an employment-end approval.

## Evidence and limits

- Disposable PostgreSQL fresh migration replay and restricted-role execution passed with `VMMS_TEST_OFFBOARDING_RESTRICTED=yes`. Use an isolated loopback PostgreSQL instance with no existing `vmms_cf_runtime` role and a migration owner permitted to create roles and databases. The test creates and removes its own restricted role and database.
- The fixture exercises the real migration ACL, without copying runtime privileges. Existing baseline table reads remain subject to RLS. Direct HR lock and timezone function execution remain denied to the restricted role.
- API checks cover independent approval, missing and revoked HR grants, superseded profiles, stale MFA, idempotent replay, audit, and preservation of another site's session.
- Desktop and mobile browser checks use synthetic API responses. Hosted browser acceptance and production migration review remain pending.
- The production catchment ledger remains at 401. Migration 405 requires separate staging evidence and release approval before production use.

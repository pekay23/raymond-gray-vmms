# Cloudflare ledger guard recovery

Release run 52938440866 activated API 97fb94b6 and web 39bcee52. Independent
public health and session checks returned 503
`VMMS_PRODUCTION_PREFLIGHT_FAILED`. Restored the exact prior web 10ca7867 and
API dfd462af versions in reverse order. Public health and session returned 200
and OIDC start returned 302 after restoration.

Read-only production schema metadata reported 195 migrations through
`400_edge_personal_partner_hr_read.sql`. The release used the older
`evProductionLedger` guard, which does not accept that ledger. The previously
running edge-read guard uses `edgeReadProductionLedger` and includes the
corresponding permission and RLS checks. The candidate now uses that guard.
No database migration, policy, binding or credential was changed.

The new current-ledger Workerd proof builds the actual API entry point and
executes it against a disposable PostgreSQL 17 database with a restricted
runtime identity. It checks health, anonymous session, rejection of unexpected
ledger drift and restored health. The current verification workflow runs it
alongside the full suite. Public Cloudflare challenges on hosted CI do not
prove application health. Independently check public health, session and OIDC
after activation and restore the prior versions if those checks fail.

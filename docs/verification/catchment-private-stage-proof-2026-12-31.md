# Private catchment staging proof

## Scope

The proposed pilot uses the existing private `raymond-gray-vmms-employee-stage`
Worker and its existing Hyperdrive, plus the existing Vehicle Services staging
Worker. The VMMS Worker has no public route. The catchment gate defaults to
disabled and accepts only a maximum 30-minute synthetic window.

The fixture fixes the organisation, site, integration actor, customer subject,
vehicle reference, external request ID and HMAC key ID in
`apps/api/src/cloudflare-catchment-stage.ts`. All five v2 POST routes retain
the owning path-bound HMAC verifier. A durable database counter allows at most
20 authenticated calls, including retries. No user login, production policy,
tariff, technical or finance authority is created by this fixture.

## Database and custody

`scripts/catchment-stage-migrate.mjs` requires the exact
`raymond_gray_vmms_employee_stage` database and `vmms_staging_owner`.
It verifies the entire checksum ledger through 402 and applies 403, 404 and
`scripts/sql/catchment-stage-restricted-grants.sql` in one transaction.
The worker remains `vmms_employee_stage_worker`. The grant file lists every
new table, column and function privilege. It grants no financial, safety,
policy or dispatch authority. The fixture adds only three integration
capabilities to the synthetic actor and a separate synthetic verifier for
the account record. Registry changes are audited.

`scripts/catchment-stage-seed.ts seed|retire` creates or revokes the exact
synthetic fixture using the separate staging owner. Retirement disables both
actors, revokes grants and the identity link, records account revocation and
retains audit. It does not delete business records. Both commands require
explicit staging environment flags and a protected owner URL file.

The VMMS secret binding is `VMMS_CATCHMENT_STAGE_HMAC_SECRET`. The matching
Vehicle Services secret must be generated and transferred through approved
protected custody, never printed, logged or committed. Its exact binding name
and signing contract must be agreed with Vehicle Services before deployment.
No other secret or new credential is needed by the VMMS receiver.

## Capacity check

Read-only account inspection on 31 December 2026 found Workers Paid Standard,
with subscription period 12 December to 12 January. Account analytics showed
120,450 requests and 14,235,168 CPU milliseconds in the period through 16:47
UTC, versus 10 million requests and 30 million CPU milliseconds included.
D1 inventory was zero and D1 analytics returned no usage. Cloudflare lists
100,000 databases, 25 billion rows read, 50 million rows written and 5 GB
storage included with Workers Paid. One small synthetic database fits the
observed capacity. This is shared account capacity. Recheck usage, database
inventory and plan before opening the window. Stop if headroom or isolation
cannot be verified. No upgrade or spending limit change is authorised.

Sources
[Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)
and [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/).

## Local evidence

The following command starts and removes a loopback-only PostgreSQL cluster.
It runs the real staging migration in rollback mode and then commits it,
seeds the synthetic records, checks restricted access, signed submission and
replay, altered content, path and subject denial, unapproved zone refusal,
fixture retirement, the 20-call limit and checksum drift. The Workerd option
also bundles the actual private Worker with Wrangler dry-run and exercises it
through Miniflare and the restricted PostgreSQL login.

```sh
VMMS_PG_BIN=/path/to/postgresql/bin node scripts/catchment-stage-postgres-proof.mjs --workerd
```

The full synthetic quote, payer, entitlement, safety and cross-application
tests are recorded separately in the catchment integration verification.
No approved operational boundary, tariff, invoice or dispatch is established
by the hosted synthetic fixture. Invoice access remains denied without its
independent finance grant.

## Hosted gates

Before any hosted mutation, review the matching Vehicle Services candidate,
its protected secret transfer, exact database and binding targets, and CI for
both exact heads. Recheck account usage and verify the protected staging
execution path. Apply only the guarded staging transaction, seed the fixture,
deploy the private receiver disabled, install only the matching protected
bindings, then open the time-limited window. Verify signed submission, tracking,
callback, replay and negative cases. Disable both gates, retire the fixture,
remove pilot secret bindings and delete only the isolated synthetic D1 after
retaining the proof and audit. Stop on any unexpected cost, identity or scope.

The existing protected staging UI points at a different database. It cannot
exercise this private employee database without a separately reviewed ingress
and identity bridge. Do not expose the private Worker or migrate that other
database to obtain a browser screenshot. Hosted browser acceptance remains
pending until that path is reviewed and verified.

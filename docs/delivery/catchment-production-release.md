# Catchment production release preparation

The protected workflow `vmms-catchment-release.yml` prepares a disabled-by-default code release. It has not been run. The separate customer activation requires the Vehicle Services and Auth release and approved operating records.

## Release controls

The workflow requires an exact SHA on main, a successful push verification for that SHA, the protected production environment, and matching release and backup verification SHA variables. The expected active API and web version IDs must be independently confirmed. Existing Cloudflare and migration secrets remain in protected storage.

The metadata preflight checks the direct reviewed database target, exact 400 ledger, restricted runtime role and needed privileges. It checks the 401 ledger and catchment RLS after migration. A failure stops the release. Missing privileges require a separately reviewed least-privilege change. The preflight does not grant permissions.

The workflow uploads inactive versions, activates a bridge that accepts exactly the 400 or 401 ledger, verifies public health, applies only migration 401 under the existing migrator, and then activates the strict API and staff web. Both new Worker configurations explicitly disable direct submission. The bridge remains a valid recovery target after 401. Do not restore an old 400-only API after the migration. If an activation fails, inspect the active version and preserve the additive migration.

## Local evidence

The bridge and strict bundles built with Wrangler dry-run. Disposable PostgreSQL 18 and Workerd passed the full 196-file migration and rollback proof, strict and bridge health, simulated 400/401 ledger acceptance, drift rejection, and enabled synthetic v2 request tests. The bridge ledger test changes only the synthetic ledger after migration. The production migration baseline unit test and TypeScript checks passed. The production workflow and hosted migration have not been executed.

## Remaining activation decisions

The owner confirmed the v2 contract. Management must supply the approved reference coordinates, boundary, measurement and operating terms. Finance must supply approved GHS tariffs, premiums, tax, rounding and payer terms. Technical management must supply named grants and current safety/equipment criteria. Do not create substitute approvals or assume round-the-clock coverage.

Auth and Vehicle Services must complete the customer callbacks, dedicated client registration, explicit account/vehicle linking, revocation, durable consent and hosted negative tests. Use short, reusable secure sessions and a clear return to the requested journey. Confirm privacy and provider arrangements and obtain the required protected release review.

Only then prepare a separately reviewed configuration change for the three VMMS v2 flags, the dedicated actor and keyring, the matching Vehicle Services gates and their secret bindings. Verify signed requests, scope, quote disclosure, replay, revocation, safety holds and logout in the hosted environment. Preserve v1 and keep marketplace dispatch disabled.

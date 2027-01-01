# Migration 401 release review

The owner approved production application of 401_service_catchment_recovery.sql.
Its SHA-256 is 3c145e2430b6b706435b7b4ae46b6045ba8fa4e387651968060455ca91318277.
This approval covers the additive schema and the compatible API guard only.
Catchment submission, provider integration, evidence storage, financial
activation and site-specific authority remain disabled or separately gated.

## Release and recovery

The protected workflow requires the exact current main commit, successful
main verification, the expected active API/web versions and bindings, and an
exact 400 production ledger. It uploads and activates a 400/401-compatible API
before a separate protected migration job. The latter rechecks the bridge and
applies only 401 under the restricted migration principal. The transaction
uses lock and statement timeouts. Postflight checks the ledger, restricted
privileges and public health. No web deployment is performed.

If bridge smoke fails before migration, restore the previous API. After 401,
retain the compatible bridge. The previous 400-only API is unsafe on 401.
Do not delete the migration, overwrite production data or roll back the
schema. If postflight fails, stop and investigate metadata with the restricted
identity before any further action. A separate approved recovery is required.

The workflow is tag-triggered and uses the existing protected production
environment. Release requires the exact verified main SHA. The first protected run 53160593831 passed the read-only production ledger
and role check, then stopped before upload or migration. Its generic error
did not identify the failing bridge subcheck. Stage-specific diagnostics now
identify the step. Any failed public smoke, including a Cloudflare challenge,
stops the release.

The release also requires an exact successful hosted staging proof referenced
by the protected VMMS_401_STAGING_PROOF_RUN_ID variable. No approved hosted
401 proof workflow currently exists. Do not set this variable to local or
unrelated evidence. Establish an isolated staging database and reviewed
candidate identity, prove the exact source and record the hosted run before
requesting protected production approval again.

## Local verification

The disposable PostgreSQL 17 / Workerd proof exercises the production API
entry before and after 401 and rejects drift and missing privileges. No live
database, credentials or staff records are used by this proof.

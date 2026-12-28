# Parts production release

The owner authorized the reviewed production release. The release includes
additive staff workspace migrations 382–388, parts migrations 389–391 and
restricted Worker privileges in 392. No synthetic accounts, grants, stock,
finance records or location data are seeded into production.

The tagged workflow requires a successful verification run for the exact
commit. It checks the active versions and production schema read-only, uploads
inactive candidates, activates a schema-prefix-compatible API bridge, applies
the reviewed migrations, then activates the API and web. If migration fails,
the bridge remains active and the additive schema is preserved for review.
The Worker role receives only the specific new table and function privileges.
Evidence storage and scanning remain disabled in the production configuration.

Local verification includes the restricted PostgreSQL 17 upgrade proof,
application tests, builds and Wrangler dry runs. The release workflow records
its production checks and version IDs in GitHub Actions.

The first production preflight stopped without writes because the live ledger
contained 174 entries, matching the P03 release record, rather than the assumed
176. The revised bridge uses the exact P03 source and accepts only an exact
reviewed ledger prefix from 174 through 187. The production preflight requires
the exact 174-entry baseline before activation. The disposable PostgreSQL 17
proof now exercises the 174-to-187 upgrade, including migrations 380 and 381.

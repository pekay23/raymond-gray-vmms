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

# Catchment release preparation

The integrated candidate contains staff migrations 401 and 402 followed by
catchment migration 403. The production baseline remains 400. The former
catchment release workflow is disabled until an integrated release and rollback
plan is separately reviewed. Production migration commands remain restricted to
the existing 400 release.

The local bridge checks exact ledger prefixes from 400 through 403 and the
strict candidate requires the complete integrated ledger. Neither enables
customer submission by default. A future release must verify each migration,
restricted grants, backups, bridge compatibility and the exact active versions
before any production operation.

Local PostgreSQL and Workerd checks cover the integrated ledger. Hosted
activation still requires scoped Auth and Vehicle Services proof, approved
management boundary and hours, Finance tariffs and payer terms, technical
grants, location-provider privacy approval and separate deployment authorization.
Marketplace dispatch stays disabled.

The integrated staff UI candidate additionally includes migration
`404_staff_role_access_reauthentication.sql`. Its production activation remains
unapproved. See the [current requirements and hosted review](../verification/requirements-hosted-release-review-2027-01-01.md)
for the failed hosted pilot, cleanup and remaining release gates.

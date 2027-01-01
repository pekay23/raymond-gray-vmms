# Isolated UI proof connection

The manual VMMS verification workflow reads the protected repository secret
`VMMS_UI_STAGE_OWNER_URI`. An authorized owner can enter the direct connection
URI for project `solitary-wind-26014964`, branch
`br-twilight-king-bjoj02wg`, database `raymond_gray_vmms_employee_stage`,
role `vmms_staging_owner`, in the GitHub secret editor. Obtain it from the
Neon console for that exact branch and database. Use the direct endpoint
`ep-ancient-snow-bjasmex7.c-3.eu-west-2.aws.neon.tech` with TLS and
`sslmode=verify-full`. Never paste the value into chat, workflow inputs,
repository files, or command arguments.

The bootstrap validates the endpoint, role, database and TLS settings before
connecting. SQL checks the actual database, user and migration ledger before
any writes. The URI stays in process memory and the migration subprocess
environment. Remove the repository secret immediately after the bounded
bootstrap and retirement operations are finished. Restrict repository and
workflow access to authorized operators. The owner must re-enter the secret
for a later operation if it has been removed.

The runtime UI uses its dedicated restricted Hyperdrive role. The staging
owner credential is never installed on a Worker. The existing file based
migration path remains available for the separate synthetic proof workflow.

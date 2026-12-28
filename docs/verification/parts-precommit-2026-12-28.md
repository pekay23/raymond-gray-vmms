# Parts pre-commit review

The isolated checkout contains the parts workflow, workspace navigation and
related staff workspace changes. The GitHub main branch matched the checkout
HEAD at review time. The isolated checkout's origin points to the local main
checkout, which has unrelated uncommitted changes and a different branch.
Do not push to that local origin or merge its working tree.

## Checks

- `bun run typecheck`, `bun run build`, `bun run docs:check` and
  `bun run docs:test` passed.
- `node --import tsx scripts/vmms-local-journey-runner.mjs --tests` passed
  281 API tests and 63 web tests. One S3/ClamAV integration test was skipped.
- The parts Chrome journey and nine responsive widths passed in the prior
  layout verification. See [layout verification](parts-redesign-2026-12-28.md).
- The PostgreSQL 17 historical migration and restore proof passed on a new
  disposable container. The proof now pins the historical 382 boundary in a
  temporary candidate while checking the current local manifest separately.
- Production Worker configuration checks and API Wrangler dry run passed.
- `git diff --check` passed. A limited scan found no private keys, GitHub
  tokens or live payment keys in changed files. Local synthetic database URL
  templates are present in the journey runner.

The review corrected the Parts Logistics workshop-edit restriction and added
a PostgreSQL regression check. No production data was accessed.

## Release boundary

Migrations 389–391 are local-review migrations. The production ledger ends at
381 and the production API checks that exact ledger. A separately reviewed
migration and API release is required before enabling these workflows in
production. The production migration runner currently rejects the full local
manifest. Do not promote the local migrations by changing the ledger alone.

A main push can trigger the production web deployment when the repository's
release variables match the pushed SHA. Review that deployment boundary before
pushing to main. No commit, push, deployment or production migration was made.

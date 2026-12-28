# Pre-main review

- `bun run build`, `bun run typecheck` and `git diff --check` passed.
- `node --import tsx scripts/vmms-local-journey-runner.mjs --tests` passed against disposable PostgreSQL with 276 API tests passed, one skipped, and 62 web tests passed.
- `bun run docs:test`, `bun run verify:release-evidence:test`, `node scripts/check-production-worker-config.mjs` and `node --test scripts/check-production-worker-config.test.mjs` passed.
- Local Chrome verification passed for payer statements, receivables and repeat-visit guidance using synthetic records.
- `bun run verify` did not pass in the host environment. Its database-dependent checks lacked local database settings, and one browser check required Edge. The disposable PostgreSQL suite above covers API integration separately. CI remains responsible for the complete configured verification environment.
- The separate full work-plan browser run was interrupted after it did not complete promptly. Physical-device and operational acceptance remain open.

The candidate includes migrations 382–388. No production migration or deployment was executed manually. The repository's main-branch web deployment job requires a separately configured matching reviewed release SHA and deployment-ready flag. No release approval or deployment settings were changed.

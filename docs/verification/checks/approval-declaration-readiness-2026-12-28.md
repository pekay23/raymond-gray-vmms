# Approval declaration readiness

Source base: 583fa55c019ace3c7a3054989e6c8507494ca8e8.

The work-order readiness view now identifies missing, incomplete and stale technician declarations. It compares the latest declaration's actor and work-entry IDs against the current assignment and work records. A current declaration clears this diagnostic blocker only. It does not grant G2 authority or perform Supervisor sign-off.

Verification used a disposable PostgreSQL runtime:

- `node --import tsx --test apps/api/test/work-order-completion-readiness.test.ts` passed 9 tests.
- `bun run --filter @vmms/web assets:generate && bun run typecheck` passed.
- `node --import tsx scripts/vmms-local-journey-runner.mjs --tests` passed API 282, skipped 1, and web 63. The database-backed foundation test checks the blocker before and after a declaration and confirms the overall state remains blocked.
- `git diff --check` passed.

Remaining work includes effective G2 authorization, separate Supervisor G3 and Team Lead G4 signing, inspection and rework transitions, G5 integration and approved operational policy and authority. No production approval is implied by this test.

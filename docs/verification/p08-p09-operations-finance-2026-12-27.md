# P08 and P09 operations and finance verification

## Status

Both phases remain in progress. The owner requested work from P08 onward while earlier integration checks remain open. No phase exit or production readiness is claimed.

## P08

- Workshop gate guidance now uses current observations, the latest scope response, current plan and handoff, and open hold counts. Observations and payer consent do not confer technical authority. Gate states remain pending under the existing response contract.
- Duplicate partner claims for a reservation return a specific conflict. The database unique constraint remains the final arbiter. A PostgreSQL test was added and remains unrun.
- Three focused gate guidance unit tests passed. Full request-to-release journeys, partner isolation, assignment races, recovery and browser acceptance remain unverified.

## P09

- G5 shares the finance-period and work-order locks, locks the current commercial grant, checks the release version and open holds, rejects duplicate handover, and advances the work-order version with the command event, receipt and outbox.
- G5 checks the payer, pending refunds and exact net settlement of a single issued invoice. Multiple issued invoices require review. Guarantees are not treated as payment.
- Migration 381 adds a scoped grant-lock function and invoice read policy. The candidate now expects 176 migrations. The migration has not been applied to production or rehearsed on PostgreSQL.
- Eleven synthetic G5 tests passed. These exercise a fake database adapter and do not establish SQL, RLS, locking or concurrency behavior.
- The existing billing, costing and closeout-readiness unit tests passed 6/6. Complete financial posting, document, refund and G5 reconciliation and finance browser checks remain unverified. Live financial rules and guarantees require owner and Finance review.

## Checks and limits

API typecheck, documentation validation, traceability, phase-index validation, migration manifest checksums for 176 files, proof-script syntax checks and diff checks passed. CodeGraph sync and affected-test selection completed. The local Graphify code-only update completed without a model backend.

The PostgreSQL, real storage/scanning and browser checks were not rerun because the earlier execution environment denied required operations. A previously edited P07 integration fixture is preserved and remains unverified. Production migrations, data, credentials, grants and deployments were untouched.

## Next verification

On an approved disposable test host, run the PostgreSQL migration, restricted-role and race proofs through 381. Exercise duplicate partner claims, G5 with current and stale releases, concurrent holds and refunds, pending and net credits, and competing handovers. Run the full API and browser journeys for P08 and P09, including independent inspection and finance reconciliation. Resolve failures before marking either phase verified. Obtain Finance decisions for unresolved live policies and multiple-invoice or guarantee handling before enabling those paths.

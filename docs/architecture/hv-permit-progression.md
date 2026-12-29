# High-voltage permit progression

This is the review candidate for the site-configured permit workflow. It does not
supply an OEM procedure, qualification, staff grant, validity period or live
approval. Those remain separately governed records.

## Decisions and scope

1. An authorised technical policy author drafts a permit policy against an
   approved high-voltage technical policy and accepted controlled evidence.
   A different authorised reviewer approves it. The site supplies qualification
   codes and maximum validity. Withdrawal prevents further use.
2. The Head or System Administrator nominates staff for the specific technical
   policy in HV responsibilities. Nominations do not issue grants or establish
   competence. The existing authority and qualification registries remain
   separately controlled.
3. Following payer consent, technical review and independent price review, the
   nominated qualified issuer proposes a time-limited permit against the exact
   scope and accepted work-order evidence. A separate nominated qualified
   reviewer issues it. The assigned supervisor must also be currently qualified
   and nominated for that technical policy.
4. Dispatch checks the signed permit, current policy, scoped qualifications,
   grants, nominations, evidence, assignments and expiry. Execution and closeout
   recheck the signed permit. Changes, suspension, revocation or expiry stop
   progression. A changed scope requires the normal new review and dispatch.
5. Authorised staff may suspend, close or revoke a permit. All transitions
   retain attributable history, command receipts, domain events and outbox
   entries. A nomination or UI selection alone cannot clear a hold.

## Release sequence

This candidate requires migration 399 and the already reviewed 398 baseline.
The strict HV Worker accepts only the complete 399 ledger and the required
append-only privileges. The existing 398 Worker will reject 399. Before any
production migration, separately review and deploy the ledger bridge from the
398 codebase, which accepts the exact 397, 398 and 399 ledgers while retaining
the existing application behavior and the reviewed OIDC callback diagnostics. Verify the bridge and its ACL checks first.
Apply only the separately authorised, checksum-verified 399 migration using the
restricted migration identity, then verify bridge health. Deploy the strict
HV Worker and corresponding reviewed web build only after that verification.
Keep the bridge as the rollback target after 399. Rolling back to the original
398 Worker would fail its ledger gate. Do not reverse the migration or relax
preflight. No live rollout or qualification provisioning is performed by these
local proofs.

## Acceptance still required

The site must supply the effective vehicle-specific procedures, evidence,
qualification assessments, named grants and validity decisions through the
controlled authority process. Confirm safe staff separation, actual role
placements, operational UAT and device evidence before enabling operational
use. Local synthetic results do not establish any real staff member's authority.

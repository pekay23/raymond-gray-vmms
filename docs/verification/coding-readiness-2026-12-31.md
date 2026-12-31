# Coding readiness review

Scope: frontend, backend, database contracts and automated verification against the
[master specification](../sources/master.md), [requirements](../requirements/requirements.json)
and [delivery tasks](../delivery/tasks.json). Staff sign-off, physical devices and
site configuration are tracked separately and do not count as missing code by
themselves. This review does not certify every source requirement complete.

| Phase | Code evidence | Remaining coding review |
| --- | --- | --- |
| P01 | Cloudflare Worker API/web, shared Auth and release verification | Reconcile obsolete hosting tickets with the actual Cloudflare deployment design. |
| P02 | PostgreSQL migration, restricted identity, replay and restore tests | Check historical import and recovery tickets against current executable paths. |
| P03 | Staff placement, account lifecycle, scoped reads and role browser proof | Review remaining account recovery and permission combinations against source requirements. |
| P04 | Intake, callbacks, related work and draft recovery browser proofs | Reconcile historical import and customer history edge cases. |
| P05 | Evidence quarantine, scanner adapter, HV permit and independent inspection proofs | Private hosted evidence rollout remains disabled. Review storage and restore candidate separately. |
| P06 | Versioned tariff proposals and payer scope validation; attendance tariff is derived from the current approved payer response and effective rate in the server transaction | Broader source pricing and explicit policy-dependent calculations remain incomplete. See `proposeVehicleTariffAttendance` and the PostgreSQL test `tariff attendance uses the current payer scope and approved rate with independent review`. |
| P07 | Signed intake, tracking and separate pricing routes | The direct contract explicitly returns an unavailable quotation in tracking. Published base tariffs are separate and cannot be treated as a quote. See `docs/architecture/vehicle-services-direct-contract.md` and the signed-route persistence tests. Cross-service recovery remains to be traced. |
| P08 | G2–G4, task execution, holds, independent inspection and HV browser proofs; person-level reservation exclusion and approved affiliation checks | `technician-reservations.ts` and migration 130 enforce interval overlap and affiliation scope. Separate partner competence, travel and insurance checks still need source-to-code review. |
| P09 | Checked/issued invoice, allocation, receipt, refunds and G5 lock proofs; non-issuable preview | Issued-part checks validate site/order provenance and reject fully returned reservations at proposal, approval, check and issue under the stock receipt lock. The PostgreSQL inventory test covers the fully returned denial. Partial-return attribution, price allocation, other source kinds and multi-invoice reconciliation remain separate work. |
| P10 | Restricted HR, attendance and staff lifecycle synthetic proofs | Review unimplemented personnel lifecycle tickets against current UI/API contracts. |
| P11 | Payroll calculation, payable and correction proof paths | Review remaining posting and adjustment paths without enabling unapproved policy. |
| P12 | EV report, scoped sharing and revocation proof paths | Hosted private trust configuration remains separate from code verification. |
| P13 | Full lint, typecheck, build, PostgreSQL and Chromium verification | Reconcile remaining source requirements with actual executable tests. Green automation does not prove all 260 requirements. |

The [phase index](phase-acceptance-index.json) maps requirements and tasks to source
references and checks. Its statuses include older planned entries that require
individual source inspection. Do not mark them complete solely from a passing
suite. The [after-sales comparison](after-sales-finance-workshop-comparison-2026-12-27.md)
and [adoption review](after-sales-adoption-2026-12-27.md) distinguish adopted
patterns from reference-only policy.

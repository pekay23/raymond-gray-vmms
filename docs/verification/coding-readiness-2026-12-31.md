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
| P06 | Versioned tariff proposals and payer scope validation | Broader source pricing and explicit policy-dependent calculations remain incomplete. |
| P07 | Signed intake, tracking and separate pricing routes | Trace pricing availability in tracking and cross-service retry/recovery. |
| P08 | G2–G4, task execution, holds, independent inspection and HV browser proofs | Review partner capacity, competence and overlap handling against source requirements. |
| P09 | Checked/issued invoice, allocation, receipt, refunds and G5 lock proofs; non-issuable preview | Verify source-specific provenance for labour and other charge kinds; this change validates issued-part movement identity and site/order scope only. Returns, price allocation and multi-invoice reconciliation remain separate work. |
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

# Production acceptance reconciliation

## Release evidence

Main `1299e57e9325a6e1bcfe7e773d9e4c0c489d3044` has the same tree as the
reviewed and deployed candidate `e49803067fb6e3ec9f58cd2cd6c3b5fc365ffbc5`.
[PR 15](https://github.com/pekay23/raymond-gray-vmms/pull/15) merged the integrated
navigation, Auth diagnostics, EV trust and HV progression work.
[Production release](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52473916282)
passed with the compatible bridge, migration 399 and strict Worker activation.
The restricted production metadata checks passed at 193 and 194 ledger entries.
[Main verification](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52474426470)
passed `npm run verify` and `npm run verify:release-evidence`. The separate
[Workerd review](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52470436404)
also passed for the exact candidate.

Read-only public checks after deployment returned 200 for the web root, readable
intake route, health and anonymous session, and 302 to shared Auth for OIDC
start. The owner confirmed real sign-in before this cutover. A fresh real
authenticated journey after cutover was not independently exercised. Cloudflare
reported API `266c6212-22da-4392-977d-4f45358c34c1` and web
`a4b50362-02f4-4568-84a1-a5835811d621` each at 100%.

The automated role proof covers 30 synthetic accounts and 217 visible pages.
Separate synthetic workflow proofs cover G2 progression, independent inspection,
HV permit progression and denial, scanner behavior and restricted database
boundaries. These are not staff UAT or physical-device sign-off.

## Phase evidence and remaining acceptance

| Phase | Verified scope and evidence | Remaining boundary |
| --- | --- | --- |
| P01 | Release provenance and public entry, as above | Real authenticated post-cutover staff journey and operational sign-off |
| P02 | Restricted PostgreSQL migration, ACL and restore rehearsals; release ledger checks | Retain operational backup/restore and rollback evidence for subsequent changes |
| P03 | [Staff access](p03-staff-access-2026-12-27.md), scoped synthetic role navigation and denial | Actual staff placement and identity-owner acceptance |
| P04 | [Portal reception](p04-portal-reception-2026-12-27.md), intake and readable site navigation | Staff reception and customer acceptance |
| P05 | [Safety review](p05-evidence-technical-readiness-2026-12-27.md), synthetic scanner and HV denial proofs supersede earlier local listener failures | Production evidence remains disabled; controlled procedures, equipment status, named qualifications, independent grants and physical camera acceptance |
| P06 | [Policy and intake](p06-p07-policy-intake-2026-12-27.md), configurable policy behavior | Site-specific Finance and tariff decisions and controlled activation |
| P07 | Direct pricing and service-request browser proofs in [workflow release](production-workflow-release-2026-12-28.md) | Approved public configuration and joint platform acceptance |
| P08 | G2–G4 and HV synthetic workflow proofs, [workflow release](production-workflow-release-2026-12-28.md) | Real site procedures, staff placements, independent review and partner acceptance |
| P09 | G5 locking and settlement tests; [after-sales adoption](after-sales-adoption-2026-12-27.md) | Finance approval of applicable policies and unsupported reconciliation cases; no live posting tested |
| P10 | Restricted HR, self-access and synthetic staff lifecycle checks | Actual HR access and employee acceptance, attendance on physical devices |
| P11 | Synthetic payable and source-linked adjustment proofs in [P10–P13 review](p10-p13-start-2026-12-27.md) | Payroll activation, approved policy and Finance sign-off |
| P12 | [EV trust](ev-report-trust-2026-12-29.md) and revocation checks with synthetic keys | Approved signer fingerprints, recipient policy and external acceptance |
| P13 | Exact candidate and main CI plus guarded production release above | Guided staff UAT, physical GPS/camera, live identity and explicit management acceptance |

Earlier checkpoint failures describe their original runs. Later successful
synthetic checks supersede those specific failures only. The tracker still
contains planned, configuration-required and in-progress requirements. Neither
a green build nor a production deployment closes those requirements.

## After-sales comparison

[Reference review](after-sales-finance-workshop-comparison-2026-12-27.md) and
[adoption verification](after-sales-adoption-2026-12-27.md) cover job-linked
billing, statements, receivables, intake and controlled workshop workflows.
Separate Accounts estimate authority, banking evidence, thresholds and additional
delivery remain decisions. No showroom ownership, tax rates or reference
payment instructions were adopted.

## Next operational checks

Use approved named accounts and actual site-specific evidence. Head and System
Administrator verify access and nomination scope. Advisor and dispatch verify
intake and payer consent. Team Lead, Supervisor and Technician verify independent
technical review, blocked dispatch and execution. Quality verifies independent
inspection and hold denial. Parts verifies receiving, quarantine, reservation,
issue and return. Finance verifies authorized invoice, payment, refund and G5
controls. HR verifies private attendance and offboarding. EV verifies approved
recipient access and revocation. Record device, role, site, outcome and reviewer
for each applicable journey. Keep production evidence and external trust
disabled until their owners authorize the exact configuration.

## Signed-out page follow-up

The web-only [release](https://github.com/pekay23/raymond-gray-vmms/actions/runs/52591472635)
activated version `689d2998-cc68-4a8b-98bf-394f677875f6`. The hosted smoke
received a Cloudflare challenge. Independent local Chrome checks at 390px and
1280px verified the signed-out card, both sign-in links, no duplicate card
label, no page errors and no horizontal overflow. The public entry, health and
shared Auth handoff also passed. The API and database were unchanged.

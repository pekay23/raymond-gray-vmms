# Vehicle operations acceptance review

This review covers the five December documents and the current local implementation. The two 7 December operating-remuneration documents contain the same body text. The 16 December addendum revises the combined call-out tariff. Local verification does not establish production readiness.

| Area | Implemented and checked locally | Remaining acceptance |
| --- | --- | --- |
| Booking and tracking | Signed platform intake, stable replay, site-scoped tracking, structured reported preferences, failed-transfer review and approved tariff publication. PostgreSQL and HTTP fixture coverage. | Provision service identity and site grants, configure secrets and run joint deployed checks. |
| Legacy vehicle records | Restricted immutable snapshot import, duplicate protection, independent append-only reconciliation and read-only platform export. Disposable export and PostgreSQL tests. | Authorised export, review, reference/count reconciliation and retention decisions. No production data moved. |
| Service types and incidents | Service requests, work orders, linked incident and recovery controls, separate booking packages and scoped assignments. | Exercise real service-centre workflows, capacity and exception cases with approved procedures. |
| Safety and technical release | Governed inspection, evidence, hold, technical release and commercial handover controls. | Approved site procedures and real equipment, staff and safety evidence acceptance. |
| Rates and parts | Effective approved rate versions, public base tariff selection, pricing calculation and parts markup tests. | Approved commercial rates, precision/tax policy and quotation acceptance in the operating environment. |
| Labour and variation | Task labour, diagnostic evidence, scope proposals and payer decisions are recorded separately. | Validate actual versus billable time, visit equipment charges and training exclusions with site UAT. |
| Client billing | Approved source and policy, invoice checking and issue, verified payment allocation, receipts, controlled refunds and financial document generation. | Approve legal and tax configuration, payment verification sources and delivery transport. Test real delivery and external payment reconciliation. |
| Management finance | Source-linked double-entry journals, budgets, shared-expense allocation and scoped reporting/export. | Approve chart, budgets and allocation rules; reconcile against finance records. |
| Partner work | Scoped agreements, capacity, claim review and verified settlement controls. | Confirm insurance evidence and partner privacy with actual partner roles. |
| Mobile and workshop remuneration | Distinct policy/roster approval, period review and lock, base-only payable posting with independent authority. Calculation tests cover the distinct scheme examples. | Source-linked contribution and reversal reconciliation for top-ups remains required. Posting rejects nonzero top-ups and corrected statements. No bank payment is performed. Reconcile approved workbook examples before payroll activation. |
| Vehicle HR | Scoped employment profiles, attendance and corrections, leave entitlement and approval, restricted document references and self-only views. | Provision policy/grants and test real retention, employment and payroll commencement data. |
| EV/hybrid insurer assessment | Structured case and template approval, independent signed PDF issuance, insurer decisions, post-repair assessment, sharing and revocation/supersession controls. | Provision signing keys and approved templates, verify insurer identity and billing, and complete insurer acceptance. |
| Deployment and usability | VMMS staff views and corporate portal archive, with local API, web and database tests. | Approved deployment, authenticated browser and device UAT, private storage/scan and backup/restore verification. |

## Verification

The local API suite ran against disposable PostgreSQL with a non-owner runtime role. The optional real S3/ClamAV integration test remains skipped without its external services. The web suite and TypeScript checks passed. Platform gates and the synthetic booking and export fixtures are recorded in the platform workspace. Tests do not establish that production credentials, grants, rates, signing keys or data are provisioned.

## Numerical checks

Repair and roadside base tariffs are 400 and 650. One authorised extra hour gives 700 and 950. Diagnostic-only additions give 1,000 and 1,250. Two extra hours plus diagnostics give 1,600 and 1,850. One extra hour plus diagnostics gives 1,300 and 1,550. Parts cost 1,000 plus expenses of 100 at 10% gives 1,210. These are test examples and do not activate a tariff.

## December source routing

The following sections were checked against the five files in the owner's Pekay collection. Section numbers refer to the headings in the original DOCX files. The first two documents have identical extracted paragraph text. The 16 December addendum revises the earlier callout examples. The 24 December Ghana proposal remains draft and differs on callout pricing. See the review register for the owner decision.

| Source | SHA-256 |
| --- | --- |
| Operating Remuneration Charges n Billing Model.docx | `17fa0928dd9a358f6756bf2e81d6e091c1954a0c95ac7d62f71b4d1b7552899a` |
| RAYMOND GRAY Sofware build Add on 7 Dec.docx | `20703f7d0d04aedc15ccc00895edfbba3a9ef889ab95a0c284cb58b0f6783711` |
| Raymond_Gray_Developer_Addendum_16_Dec_2026.docx | `8b2351c03f5104f871fa2b7c7b0baeb5b65a4c22930e959cc0044495ce56f145` |
| Raymond_Gray_Developer_Prompt_Operational_Financial_Management.docx | `312e491f19c0149e11929e65b6e64e22d3b0bcf8f68505d748cd4bdcea409f64` |
| Raymond_Gray_EV_Assessment_Developer_Brief.docx | `48c85b7495eac7226da83213de63930d2f20d686c3cd1695f404344d10d46901` |

The routing tasks below are open verification work. Their `testReferences` identify starting tests, and each task's acceptance describes the remaining check. Existing test files alone do not establish that the whole source section passes. Decisions and live approvals remain separate.

| Source sections | Subject | Phase and task |
| --- | --- | --- |
| 7 Dec §§1–2, 20–25 | Job control, customers, dispatch, facilities, job cards | P08 `P08-DEC-OPERATIONS` |
| 7 Dec §3, §§5–8, 32 | Rates, callout, diagnostics, time, configurable rules | P06 `P06-DEC-POLICY` |
| 7 Dec §4 | Booking and reported vehicle details | P04 `P04-DEC-INTAKE` |
| 7 Dec §§9–10, 26–28, 31 | Costing, markup, billing, overheads, reporting, budgets | P09 `P09-DEC-FINANCE` |
| 7 Dec §§11–15, 17–18 | Casual rates, contribution pot, ceilings, statements and payroll | P11 `P11-DEC-PAYROLL` |
| 7 Dec §16 | Private employee records | P10 `P10-DEC-HR` |
| 7 Dec §19, §§29–30 | Staffing, confidentiality, audit and exceptions | P03 `P03-DEC-ACCESS` |
| 7 Dec §25 | Evidence and technical readiness | P05 `P05-DEC-SAFETY` |
| 7 Dec §§33–36 | Acceptance, deployment, policy decisions and outcomes | P13 `P13-DEC-ACCEPTANCE`, P06 `P06-DEC-POLICY` |
| 16 Dec §§1–5, 9, 11–12 | Partner model, dispatch, safety, architecture and future scope | P08 `P08-DEC-OPERATIONS`, P05 `P05-DEC-SAFETY` |
| 16 Dec §6 | Revised tariffs, separate rate cards and settlement | P06 `P06-DEC-POLICY`, P09 `P09-DEC-FINANCE` |
| 16 Dec §7 | Access and confidentiality | P03 `P03-DEC-ACCESS` |
| 16 Dec §8 | Management reporting | P09 `P09-DEC-FINANCE` |
| 16 Dec §10 | Minimum acceptance scenarios | P13 `P13-DEC-ACCEPTANCE` |
| Finance §§1–4, 6–10 | Cost centres, overheads, profitability, updates, controls | P09 `P09-DEC-FINANCE` |
| Finance §5 | Contribution allocation and ceilings | P11 `P11-DEC-PAYROLL` |
| Finance §11 | Financial acceptance and overhead example | P13 `P13-DEC-ACCEPTANCE` |
| EV §§1–2, 4 | Case, decision support, scope and cost versions | P12 `P12-DEC-EV` |
| EV §3 | Evidence and HV safety | P05 `P05-DEC-SAFETY`, P12 `P12-DEC-EV` |
| EV §5 | Reports, access and integration | P12 `P12-DEC-EV`, P03 `P03-DEC-ACCESS` |
| EV §6 | Minimum release acceptance | P13 `P13-DEC-ACCEPTANCE` |

## Tracker routing

[Phase acceptance index](phase-acceptance-index.json) routes outstanding tracker records to the handoff phases. Each record retains its source references, owner and declared checks where available. The index is a planning aid. Some older records have no assigned executable check and are explicitly marked with their acceptance text. Review the route and original acceptance before implementation.

Run `python3 scripts/build-phase-acceptance-index.py --check` to detect drift. After changing the trackers, run the script without `--check` and review the resulting diff. Requirement and task statuses remain independent.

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

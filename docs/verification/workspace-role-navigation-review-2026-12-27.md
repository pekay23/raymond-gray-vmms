# Workspace role navigation review

## Decisions

| Area | Access and rationale |
| --- | --- |
| Vehicle learning | Workshop, service-advisor, warranty, parts, quality, EV/HV and Head roles use vehicle knowledge. System Administrator retains access to the controlled workspace. Finance, HR, payroll, sales, PDI observers and auditors do not receive it through those roles alone. A separately assigned workshop role restores access. The API enforces the same role list. |
| My employment and pay | Keep for internal staff, including in-house Finance and HR. These pages show the caller's own recorded profile and approved statements. Employment classification and payroll eligibility still depend on recorded facts. |
| Clock in and out | Keep for internal staff with an employment profile and writable site membership. Operators and partner accounts do not receive the link. |
| Leave and corrections | Internal staff retain their own requests. The sidebar labels this as My leave and corrections unless the caller has HR authority or is the site Head. |
| Site attendance and HR review | Head receives original site attendance summaries. HR access depends on current scoped grants. Review, location evidence and approvals retain their separate permissions. Finance receives no cross-staff HR access by default. |
| Vehicle finance overview | Head receives site totals. Other staff require both current reporting and invoice-read grants. The sidebar, Today and direct route use the same access hint. Detailed records and actions retain server checks. |
| Billing, refunds, ledger, financial documents, rates and payroll workspaces | Existing navigation checks the corresponding server access or grant. A Finance or payroll role label alone does not authorize these operations. |
| Controlled documents | Effective documents explicitly distributed to all site staff remain available to active staff. The document service controls the actual catalog. |
| Workshop jobs, service history, requests, quality and staff administration | Keep role-specific links. Site activity is accessible to the auditor as well as the permitted management roles. Sales and Finance do not gain workshop jobs through their roles alone. |
| Partners | Partner administrators see partner claims; partner technicians see assigned partner tasks. Neither receives RG employment, payroll, attendance or vehicle learning. If an external partner needs technical material, a separately scoped partner distribution policy is recommended. |
| VMMS Operator | Account administration and permitted shared documents remain available. No personal employment or clock links. |

## Verification

- `bun run typecheck` passed.
- `node --import tsx scripts/vmms-local-journey-runner.mjs --tests` passed with 277 API tests, one skipped, and 63 web tests.
- `node scripts/workspace-role-navigation-review.mjs` passed for 27 distinct roles in local Chrome at 390px with synthetic accounts. It also checks learning denial for non-learning roles and the finance access hint. See the [role link inventory](workspace-role-navigation-review-2026-12-27.json).
- The browser inventory reflects the synthetic grants in that workspace. Production role placements and grants can differ. No production changes were made.

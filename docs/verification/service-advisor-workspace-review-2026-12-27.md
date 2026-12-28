# Service Advisor workspace and role access review

## Service Advisor

Reviewed Today, Requests and callbacks, new request, work orders, a synthetic job and service history in the local browser. The master role description in R-M-0022 covers booking, intake, communications, estimates, consent and commercial handover. It excludes independent technical certification and unilateral warranty-payer decisions.

The advisor-only job view now prioritizes related customer requests, concerns, proposed scope and consent history, workshop findings, check-in notes, evidence and holds. Existing command forms remain available for concerns, observations and reporting holds. Scope preparation and payer-response recording remain subject to their respective grants and current versions. Combined roles retain the existing combined workspace.

The workspace header now displays all active site roles beneath the site name. The role label also appears on narrow screens and is hidden when the desktop sidebar is collapsed.

## Other roles

Reviewed navigation and sampled server read checks. The following describes the current implementation, with further walkthroughs still needed.

| Role | Review finding |
| --- | --- |
| Head of Service Centre | Operations and service-centre overview are available. Technical and financial actions retain separate checks. |
| EV and ICE Team Leads | Assigned jobs and work-plan review are relevant. Customer-care shortcuts are now hidden unless the person also has a customer-care role. |
| Supervisor | Assigned jobs and task work remain available. Customer-care shortcuts are hidden for a Supervisor-only account. |
| Technician / Engineer / Trainee | My tasks and assigned work remain available. Customer-care shortcuts are hidden unless combined with a customer-care role. |
| Quality Inspector | Daily report is readable through the active site role. Independent signing still requires a grant. |
| Parts & Inventory | Work-order reading is available. Dedicated stock reservation, receipt, issue and return workflows need the next review against the parts requirements. |
| Warranty / Customer Support | Customer requests and work orders are available. Coverage and payer decisions have separate controls. |
| Finance / Billing | Financial reports, invoices and payroll use explicit read grants. Financial data and approval rights require a dedicated access review. |
| Compliance / Records / HR | Own employee information and restricted HR documents have separate access rules. Review of other staff requires appropriate authority. |
| EV / HV Specialist | Learning is available. The general work-order role list does not include this role. Review the required assignment-scoped access before expanding it. |
| Sales Representative / PDI Observer | Sales history and PDI are separate from workshop work orders. Sales request recording remains available under its existing scope. |
| VMMS Operator | Account administration remains separate from workshop work. |

## Verification

- `node scripts/service-advisor-workspace-browser.mjs` passed against the local synthetic workspace. It verified the role label, advisor job controls and responsive widths 320, 390, 768 and 1440. [Browser evidence](service-advisor-workspace/browser-results.json).
- `node scripts/workshop-role-navigation-browser.mjs` passed for seven synthetic accounts. [Results](service-advisor-workspace/role-navigation-results.json).
- `bun run typecheck`, `bun run --filter @vmms/web test` (61 passed), `bun run build`, the isolated quality-report PostgreSQL check and `git diff --check` passed.
- These checks cover navigation and selected reads. They do not establish complete role acceptance, approval authority or production readiness. No real customer consent or financial transaction was recorded.

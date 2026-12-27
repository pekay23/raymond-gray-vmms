# P04 portal and reception verification

## Route inventory

The audience column describes the intended audience. The route components and API enforce access independently. A role label never grants technical or financial authority. The [staff access matrix](../architecture/staff-access-matrix.md) defines the role boundaries.

All paths below are relative to `/sites/:siteId/`. The shared workspace displays the page label and purpose from [workspace-pages.ts](../../apps/web/src/workspace-pages.ts).

| Route | Audience | Purpose |
| --- | --- | --- |
| `today` | Internal staff | Today · Review work and follow-ups for your role. |
| `overview` | Management | Service-centre overview · Review service-centre performance and outstanding work. |
| `activity` | Management, audit | Site activity · Review permitted site audit activity. |
| `overview/print` | Management | Print overview · Print the service-centre overview. |
| `work-orders` | Workshop | Work orders · Find and register workshop visits. |
| `requests` | Internal staff | Requests and callbacks · Review reported requests and follow-ups. |
| `requests/:requestId/reception` | Workshop writers | Record vehicle visit · Confirm a request at reception. |
| `service-history` | Workshop history roles | Service history · Find service visits by VIN. |
| `my-tasks` | Technicians | My assigned tasks · Review and update your assigned work. |
| `intake` | Workshop writers | Record vehicle visit · Register a visit for Operations review. |
| `staff` | Management, administration | People and roles · Review site roles and team assignments. |
| `staff/accounts` | Operator, administration | Staff accounts · Review controlled staff account access. |
| `messages` | Management, administration | Staff messages · Review and send permitted staff messages. |
| `documents` | Internal staff, operator | Documents · Find controlled service-centre references. |
| `vehicle-learning` | Workshop, relevant staff | Vehicle learning · Review vehicle learning resources. |
| `vehicle-payroll` | Restricted payroll | Vehicle payroll · Review vehicle payroll workflows. |
| `my-employment` | Personal access | My employment and pay · Review your employment and pay information. |
| `vehicle-payroll/periods/:periodId/payables` | Restricted payroll | Payroll payables · Review payables for the selected period. |
| `csv-import` | Restricted import | CSV import · Review controlled data imports. |
| `legacy-vehicles` | Restricted archive | Legacy vehicles · Review archived vehicle records. |
| `vehicle-hr` | Restricted HR | Attendance and leave · Review permitted attendance and leave records. |
| `vehicle-refunds` | Restricted finance | Vehicle refunds · Review permitted refund requests. |
| `management-ledger` | Restricted finance | Management ledger · Review permitted financial ledger entries. |
| `financial-documents` | Restricted finance | Financial documents · Review permitted financial documents. |
| `service-rates` | Restricted finance | Service rates · Review configured service rates. |
| `ev-assessments/:caseId` | Restricted EV | EV assessment · Review the selected assessment and its restrictions. |
| `vehicle-finance-report` | Restricted finance | Vehicle finance overview · Review permitted vehicle finance reports. |
| `partner-claims` | Partner administrators | Partner claims · Review your partner claims. |
| `partner-tasks` | Partner technicians | Partner tasks · Review your assigned partner work. |
| `finance-setup` | Restricted finance | Finance setup · Review finance configuration. |
| `sales-deliveries` | Deferred sales | Sales and PDI history · Review permitted sales and PDI records. |
| `work-orders/:orderId/print` | Workshop print | Print work order · Print the selected work order. |
| `work-orders/:orderId/progress-report` | Workshop print | Task progress report · Print the selected task progress report. |
| `work-orders/:orderId/checklists/:checklistId/report` | Workshop print | Checklist report · Print the selected checklist report. |
| `work-orders/:orderId` | Workshop | Work order details · Review the current job and permitted next actions. |

Outside the site workspace:

- `/?audience=owner` uses the separate owner session and approved vehicle links. The owner view has loading, offline, empty and retry states.
- `/?audience=staff` uses the staff session. The sign-in screen supports audience selection and invitation errors.
- `/` selects the available audience or presents the workspace chooser for dual access.
- `/signed-out` confirms local sign-out and reports unavailable central sign-out when applicable.
- Partner administrators and technicians are redirected to their permitted partner destination. They do not receive the internal navigation.
- Print routes use the selected record and their dedicated print views. The inventory does not confer print access.

## Verified locally

- The route inventory test checks every declared workspace route and resolves parameterized paths. The synthetic route sweep checks labels, purpose, overflow and unhandled errors across all 35 routes with unavailable API responses. Separate owner-empty and partner-isolation checks passed.
- The persona navigation browser suite passed its eight profiles, including multi-site landing. Desktop sidebar collapse, expansion, logo visibility, keyboard activation and opening More sections from the collapsed state passed.
- The intake browser proof passed at 390, 768, 1440, 720 and 360 CSS pixels. It covered separate payer, owner and contact fields, request conversion, draft restoration, a stale request review, returning client and vehicle selection, offline submission blocking and VIN collision, invalid and no-result messages, plus work-order VIN filtering and collision prompts. Axe reported zero violations on the intake page in those profiles.
- A Chromium extension set actual browser zoom to 200% and 400%. Keyboard traversal, no horizontal overflow and zero axe violations passed on intake at both zoom levels.
- PostgreSQL 17 API suite passed 236 tests with one existing real S3/ClamAV test skipped. The service-history test verifies full VIN, leading-zero suffix collision, invalid input, no match, site and organisation isolation, and legacy response compatibility.
- Web unit tests passed 56 of 56. Typecheck and production build passed. The build retains a large-chunk warning.
- CodeGraph sync and affected-test selection ran locally. Graphify used the existing local graph with its backend and query logging disabled.

## Boundaries and release

The route sweep uses synthetic unavailable responses and does not establish successful business workflows on every restricted page. Full operational UAT, device camera checks and hosted deployment remain open. Detailed work-order, evidence, financial and partner workflow acceptance remains in the later phases. No production data, deployment, migration, permissions or branding assets changed.

The service-history `includeMatchState=true` option returns the new match state. Requests without it retain the previous response shape. Release the API before the new web client after review of the exact candidate.

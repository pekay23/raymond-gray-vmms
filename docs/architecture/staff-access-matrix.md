# Staff access and placement

The owner confirmed on 27 December 2026 that the System Administrator and Head may appoint each other and assign existing operational roles to other employed staff. Neither may elevate themselves to management. Operator is the developer's account-administration role, with separately controlled placement. Role placement never supplies signed authority.

## Site workflow map

| Person or audience | Screens and commands | Independent boundary |
| --- | --- | --- |
| System Administrator | People and roles, staff account requests for Head appointments, site overview and activity | Cannot place Operator or appoint self to management. No automatic technical, inspection, finance or governance authority. |
| Head of Service Centre / Operations Admin | People and roles, site overview, activity and staff messages | Assigns or ends existing roles for others. Cannot administer identity credentials or signed grants. |
| VMMS Operator | Staff accounts, verified enrollment activation, existing site access changes | No workshop access from this role. Protected accounts and initial placement use the deployment-owner process. |
| Managing Director / General Manager | Site overview and separately authorized reports | No role placement or automatic financial or governance sign-off. |
| Service Advisor / dispatcher | Requests, intake, contact and assignment commands | Writable site membership and action-specific checks. Diagnostic consent remains separate. |
| EV / ICE Team Lead | Work orders, lead assignment and release workflow | Current scoped qualification and signed grant. No implied HV authority. |
| Supervisor | Work orders, task review and technical completion | Assigned scope and current qualification and grant. G3 and G4 remain separate. |
| Technician / engineer / trainee | My assigned tasks, work entries and checklist observations | Assigned work, current qualifications, procedure and evidence. No sign-off from title. |
| Quality Inspector | Independent inspections and checklist review | Current inspection grant and independent actor. |
| EV/HV specialist | Vehicle learning and EV assessment where authorized | Assessment issue and template approval use distinct grants. HV procedures remain unapproved. |
| Parts / warranty support | Parts, inventory, warranty and request workflows | Scoped commands. No automatic financial or technical approval. |
| HR / compliance / records | Attendance, leave, staff records and document review | Named HR record and document grants. Personnel confidentiality remains site scoped. |
| Payroll preparer / approver | Payroll preparation, review and approval commands in the payroll workflow | Separate current payroll grants, policy and independent approval. No self approval. |
| Billing / Finance approver | Billing, invoice, payment and policy commands in the finance workflow | Named finance grants and approved policy. No inferred thresholds or payer terms. Broader Finance setup remains outside the workshop pilot. |
| Auditor | Site activity with `audit.site.read` | Current signed read grant required. Read access does not permit mutation or export. |
| Vehicle owner | Owner portal and explicitly approved vehicle relationship | Separate owner session and relationship. No staff membership. |
| Partner administrator | Partner claims for named approved agreements | Separate external account and named manager agreement. No general staff access. |
| Partner technician | Own approved facility or independent reservations | Separate external account. No unrelated work orders or partner claims. |
| Insurer | Payer decisions recorded by an authorized staff member against the relevant assessment and evidence | No insurer staff login or blanket customer access. The insurer retains settlement authority. |
| Integration service | Signed integration endpoints | Dedicated machine credential, audience and site mapping. No staff session. |

The role catalogue is in migrations 033, 376 and 379. Lean internal staffing may hold multiple placements. Operator, partner and internal accounts cannot be combined at the same site. Independent decisions still require distinct people. The server checks current membership and action grants. Placement never edits signed grants.

The table maps existing workflow surfaces and their boundaries. The workshop pilot deliberately keeps broader Finance setup outside its navigation. Future workflow phases own remaining screens and operational policy approvals.

## Access changes

An Operator can suspend or restore ordinary site membership or change its read/write level. Each change requires a reason, current revision and idempotency key. Mutation, audit, receipt and outbox commit together. Existing VMMS sessions are revoked, and sessions issued before the change cannot regain that site on restoration. Operator and System Administrator access require controlled owner recovery. See [onboarding and offboarding](staff-identity-owner-runbook.md).

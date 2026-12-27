# Staff access and placement

The owner confirmed on 27 December 2026 that the System Administrator and Head may appoint each other on another employed account. Both may assign existing operational roles. The VMMS Operator is the software developer and handles account setup; Operator placement remains controlled separately. The System Administrator may request staff accounts for Head appointments. A request never creates a placement or signed grant. Use synthetic role rehearsals for developer access to protected workflows; production access still requires named membership and action grants.

## Site workflow map

| Person or audience | Screens and commands | Independent boundary |
| --- | --- | --- |
| System Administrator | People and roles: assign or end existing roles; Staff accounts: request setup; site overview and activity | No automatic technical, inspection, finance or governance authority. Cannot place Operator or appoint self to management. |
| Head of Service Centre / Operations Admin | People and roles, site overview, site activity, staff messages; assign or end existing roles | Cannot create identity credentials, edit profiles of role permissions or grant signed authority. Cannot appoint self to management. |
| VMMS Operator | Staff accounts, account requests, existing site access changes | No role placement or workshop access from this role. Separate controlled bootstrap and recovery. |
| Managing Director / General Manager | Management reports and reviews where an existing named grant permits them | No automatic financial or governance sign-off. Distinct role profiles and screens require review before use. |
| Service Advisor / dispatcher | Requests, intake and work order queues; request contact and assignment commands | Work access and writable site membership; G1 consent is separate. Dispatcher uses existing operational assignments until a distinct profile is approved. |
| EV / ICE Team Lead | Work orders, lead assignment, release workflow | Current scoped qualification and signed action grant; no implied HV authority. |
| Supervisor | Work orders, task review, technical completion | Assigned scope and current qualification and grant; G3 is separate from G4. |
| Technician / engineer / trainee | My assigned tasks, work entries and checklist observations | Assigned work, current qualifications, procedure and evidence; no sign-off from title. |
| Quality Inspector | Independent inspections and checklist review | Current inspection grant and independent actor; self approval denied. |
| EV/HV specialist | Vehicle learning and EV assessment | EV assessment issue and template approval use distinct grants; HV procedures remain unapproved. |
| Parts / warranty support | Parts and inventory, warranty and request updates where available | Scoped commands; no automatic financial or technical approval. |
| HR / compliance / records | Attendance and leave, staff records and document review | Named HR record and document grants; personnel confidentiality remains site scoped. |
| Payroll preparer / approver | Payroll workspace: prepare, lock and approve periods and proposals | Separate payroll grants, current policy and independent approval; no self approval. |
| Billing / Finance approver | Finance workspace: prepare, issue, verify and approve commercial records | Named invoice, payment, refund and policy grants; thresholds and payer terms must be configured and independently approved. |
| Auditor | Scoped activity and reports where a read grant exists | Read access does not permit mutation or export. |
| Vehicle owner | Owner portal, explicitly approved vehicle relationship | Separate owner session and relationship; no staff membership. |
| Partner administrator / technician | Partner claim submission and assigned work | Partner scope and named agreement or claim grants; no cross-partner access. |
| Insurer | Payer responses for assigned claims | Explicit payer relationship and command scope; no blanket customer access. |
| Integration service | Signed integration endpoints | Dedicated machine credential, audience and site mapping; no staff session. |

This is a navigation and authority inventory, not a declaration that every listed screen or role profile is complete. The active role catalogue is in migrations 033 and 376. Combined staffing can use multiple placements on one person; independent decisions still require distinct people. The server checks current membership and the relevant action grant. Placement does not edit signed grants. Missing profiles and flows remain open in P03 and their owning workflow phases.

## Access changes

The Operator can suspend or restore an existing site membership or change its read/write level. Each change requires a reason, current revision and idempotency key; the mutation, audit event, receipt and outbox commit together. The operation revokes existing VMMS sessions and prevents sessions issued before the change from regaining that site on restoration. The Operator cannot change their own or another Operator's access through this path. System Administrator access is protected from this path pending a reviewed recovery procedure.

Account requests do not establish a verified issuer/subject link. Do not link by email. The shared Auth enrollment, reviewed subject claim, recent MFA, initial bootstrap and recovery require the separate identity contract and evidence before activation.

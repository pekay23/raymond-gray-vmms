# Implementation backlog by phase

27 December 2026 · Review branch `codex/vmms-p06-p07` at `9140ea8` in `/tmp/raymond-gray-vmms-p05`. Paths below refer to that checkout. The main checkout has different code.

**Start with P05, then P06.** P01–P04 retain their recorded phase exits. Review their older tickets before reopening anything. A phase exit applies to its defined scope. It does not close every ticket routed there by keywords.

This is a targeted source review plus a complete inventory of nonterminal implementation tickets. It does not certify every requirement. Confirmed gaps below have visible code boundaries. Investigation items need a call-path review before implementation. For each ticket trace the staff screen, authenticated command, scoped persistence and returned state. If already present, link the evidence and move to verification. If partial, implement only the missing path. Maintain the existing task and requirement records separately.

## P01–P04 · Reconcile earlier work

| Phase | Existing evidence | Implementation follow-up |
|---|---|---|
| P01 | Baseline and release reconciliation recorded in the handoff | Reconcile HOST-001, HOST-002 and BUILD-MANAGED-API-002 with the deployed routing design. Resolve conflicting hosting instructions with the owner before changing deployment targets. |
| P02 | Migration and restore harness in scripts/vmms-p02-database-proof.mjs | Review migration coverage through 381 and runtime privilege checks. Separate the portal catalogue ticket from database work. Applying migrations is a release action. |
| P03 | Staff access lifecycle and enrollment in migrations 378–379 | Trace suspension through session revocation and app-owned grants. Distinguish missing lifecycle operations from disabled identity worker activation. |
| P04 | Intake and history pages and P04 browser proofs | Trace callbacks, VIN capture and draft recovery through the current UI. Preserve branding. Device testing belongs to P13. |

No new missing core implementation was established for these four phases during this review.

## P05 · Effective procedures and evidence

**Partially implemented in cfd6aeb, bb7e1e9 and 51637f8.** The readiness projection now evaluates approved class policies, document windows, policy evidence, exact vehicle and service-class qualification scope, writable membership and assigned Supervisor completion authority. EV guidance retains HV authorization, calibration and pre-use prerequisites explicitly. Test the SQL on restricted PostgreSQL. No authoritative equipment, calibration, pre-use or HV permit tables exist in the current model, so those prerequisites remain blocked until approved contracts and records are provided. Review command parity and keep unknowns blocked. Coordinate with the P08 command checks. Start with P05-DEC-SAFETY and BR-04, BR-05, BR-12.

**Activation boundary.** `apps/api/src/evidence.ts` deliberately disables production services. Inspect the existing storage and scanner adapters, quarantine, retry and restore paths before adding code. Preserve the production guard pending approval.

## P06 · Pricing into billing

**Partially implemented in 9186922.** `prepareTariffBillingSource` now derives an exact authorised-attendance amount and immutable price snapshot from one approved effective rate, while requiring separate customer and payer evidence IDs. It deliberately does not post a charge or infer tax, payer, rounding or statutory policy. The remaining integration work is to load the authorised visit, time, consent and unique effective rate from server records inside the billing command, then persist the snapshot atomically with independent approval. Preserve historical prices and reject conflicts or unapproved rounding. Track P06-DEC-POLICY.

## P07 · Direct intake and history

**Investigate across services.** Signed intake, tracking, public pricing and archive operations exist. `vehicle-services-booking-tracking.ts` returns unavailable pricing while the separate pricing route exists. Confirm the intended source contract before exposing any pricing in tracking. Trace the source outbox, stable retry key, outage recovery and redirect with the Vehicle Services owner. Trace staged rows to independent approval, canonical commit, quarantine and recovery through `legacy-vehicle-archive.ts` and the historical staging scripts. Review BUILD-HIST-07 through BUILD-HIST-11 including tickets routed elsewhere. Do not import live records.

## P08 · Workshop and partner journeys

**Confirmed gap.** `workshop.ts` returns pending for every gate. `work-order-completion-readiness.ts` always returns blocked, including G2 and sign-off. `schemas.ts` and the web client constrain the gate state. Extend both contracts and project current authoritative decisions with reasons for expiry, supersession, holds and reopening. A payer response alone cannot clear G2. Keep diagnostic and repair authority separate.

**Missing screen connections in the reviewed web source.** The API registers technical completion and technical release in `routes.ts`. No matching endpoint strings were found in `apps/web/src`. Check dynamic clients first, then wire authorised actions, stale-version recovery and independent inspection into work orders. Audit partner travel, competence, capacity, insurance and overlap handling separately from the existing claims workflow. Track P08-DEC-OPERATIONS and P08-GATE-AND-CLAIM-CONFLICT.

## P09 · Commercial closure

**Confirmed boundary.** `vehicle-g5-handover.ts` rejects multiple issued invoices and requires exact net settlement. Obtain Finance's decision on multi-invoice reconciliation, guarantees and approved terms before extending it. Keep unsupported cases blocked. The commercial-handover API also lacks a matching literal web call in the reviewed source. Connect authorised handover to the current release and display pending refunds, holds and settlement blockers. Refresh after a competing decision. Trace credits through `vehicle-management-ledger.ts`, reports and document delivery before counting reconciliation complete. Track P09-DEC-FINANCE and P09-G5-LOCKED-HANDOVER.

## P10 · HR offboarding

**Investigate lifecycle integration.** `vehicle-hr.ts` records employment end and checks employment for attendance. Trace whether an effective termination also reaches staff access, session revocation and restricted documents. If missing, connect the approved offboarding action with audit history and explicit site scope. Distinguish employment termination from other valid memberships. Migration 231 already provides self-profile access. Avoid adding the duplicate policy previously considered. Track P10-DEC-HR.

## P11 · Corrected payroll

**Confirmed gap.** `vehicle-payroll-payables.ts` includes base and top-up. Its revision check rejects corrected statements with CORRECTION_REVIEW_REQUIRED. Implement independently approved reconciliation, linked reversal and replacement posting under period locks, preserving the original liability and payslip. Show the resulting history in the payroll workspace. Require an explicit Finance decision for closed-period treatment. Do not weaken the rejection until a supported path exists. Track P11-DEC-PAYROLL.

## P12 · EV sharing

**Confirmed gap in the reviewed sharing workflow.** `ev-report-sharing.ts` supports share and acknowledgement. `ev-assessment-routes.ts` and `ev-governance-actions.tsx` lack a corresponding revocation action. Add a scoped, versioned revocation record with current authority, audit and replay protection. Enforce it on future recipient access and preserve prior disclosures. Distinguish recorded external delivery from access the system controls. Existing digest and signature checks do not establish trust in the signing key. Review trust configuration and separate assessment billing. Track P12-DEC-EV.

## P13 · Acceptance tooling

**Confirmed coverage gap.** `scripts/release-checks.mjs` runs evidence unit tests. The normal API glob excludes `vehicle-services-booking-persistence.integration.ts`. Add explicit isolated fixture execution and phase-index validation to the candidate workflow. Run the evidence checker after results are written. Bind logs to results and reject missing or altered artifacts. Review the fingerprint file filter for omitted build inputs such as patch files. Keep release authorization separate. Track P13-CANDIDATE-EVIDENCE.

## Separate verification and approval queue

PostgreSQL migration, RLS, concurrent replay, browser, scanner, storage and restore proofs are outstanding. Staff UAT, camera tests, external owner coordination, procedure authority, real signing, Finance decisions and release authorization remain separate. None of these alone establishes missing application code.

## Tracker inventory

The phase index routes 283 nonterminal implementation entries across 13 phases. Of these, 187 are planned, 77 in progress, 13 implemented, five deferred and one configuration-required. These counts describe tracker status only. P11 and P12 have explicit December verification tasks despite no open implementation entries routed there. Use the phase findings above alongside this inventory. IDs resolve in `docs/delivery/tasks.json`. Respect deferred scope.


### P01 · 3 entries

| Ticket | Status | Scope |
|---|---|---|
| HOST-001 | in-progress | Run the per-service Cloudflare and Vercel compatibility review |
| HOST-002 | planned | Review concrete staging hosting and recovery plan |
| BUILD-MANAGED-API-002 | implemented | Pin the production web proxy to the canonical VMMS API |

### P02 · 28 entries

| Ticket | Status | Scope |
|---|---|---|
| F-007 | in-progress | Create secure attachment storage and upload quarantine |
| EVID-001 | in-progress | Add scoped upload intents and immutable evidence metadata |
| EVID-002 | in-progress | Stream validated evidence to a private quarantine store |
| EVID-003 | in-progress | Lease scan jobs and append idempotent scan verdicts |
| EVID-004 | in-progress | Authorize evidence status and downloads with access audit |
| BUILD-BR-13 | planned | Append or version historical records |
| BUILD-R-M-0007 | planned | Complete multi-brand service-centre workflow |
| BUILD-R-M-0010 | planned | Stable linked customer, vehicle and work records |
| BUILD-R-M-0011 | planned | Canonical records behind forms and exports |
| BUILD-R-M-0012 | planned | Independent G1 through G5 gates |
| BUILD-R-M-0042 | planned | Typed scoped holds with release evidence |
| BUILD-R-M-0045 | planned | Retain cancelled, no-show, duplicate and repeat records |
| BUILD-R-M-0127 | planned | Tenant-site metadata and shared canonical entities |
| BUILD-R-M-0178 | planned | Atomic critical transactions and concurrency control |
| BUILD-R-U-0046 | planned | Complete lifecycle and exception transitions |
| BUILD-R-U-0071 | planned | Authenticated idempotent command contracts |
| BUILD-R-U-0075 | planned | Auditable closeout pack |
| BUILD-USER-002 | planned | No production data migration from the prototype portal |
| BUILD-USER-016 | planned | Start with one service centre and allow expansion |
| S-001 | in-progress | Persist reception drafts and scoped queue |
| S-003 | implemented | Open protective holds with attributable history |
| ORG-001 | implemented | Build site-scoped role profiles and reporting placements |
| ORG-002 | in-progress | Build the Head of Service Centre overview and staff role assignment |
| ORG-004 | implemented | Add site- and work-linked internal messages |
| AUTH-013 | in-progress | Provision isolated synthetic accounts for VMMS role testing |
| AUTH-015 | in-progress | Build a safe local role-fixture lifecycle command |
| BUILD-USER-045-PORTAL-SCREENS-001 | in-progress | Implement role-based portal screen catalogue and audit views |
| BUILD-MANAGED-API-001 | implemented | Adapt Fastify and PostgreSQL to Vercel Node and managed persistence |

### P03 · 42 entries

| Ticket | Status | Scope |
|---|---|---|
| F-004 | configuration-required | Implement authentication adapter and secure session boundary |
| F-005 | in-progress | Enforce tenant and site access in persistence paths |
| BUILD-BR-03 | planned | Check named technical privilege at action time |
| BUILD-R-M-0013 | planned | Separate role coordination from signed authority |
| BUILD-R-M-0018 | planned | Least privilege, encryption, audit and recovery |
| BUILD-R-M-0050 | planned | Named delegation matrix and decision grant snapshots |
| BUILD-R-M-0092 | planned | Skills, supervision, curriculum and assessment evidence |
| BUILD-R-M-0093 | planned | Signed grants, expiry and revocation history |
| BUILD-R-M-0094 | planned | Assignment and signoff check current privilege |
| BUILD-R-M-0095 | planned | Training expiry reminders and competence coverage |
| BUILD-R-M-0129 | in-progress | Canonical vehicle identity and VIN uniqueness |
| BUILD-R-M-0131 | planned | Complaint-task identity and canonical links |
| BUILD-R-M-0132 | in-progress | Approval and authority decision contract |
| BUILD-R-M-0137 | in-progress | Competence grant and signoff contract |
| BUILD-R-M-0141 | planned | Separate privilege action classes |
| BUILD-R-M-0142 | planned | Named substitutes, validity and conflict controls |
| BUILD-R-M-0144 | planned | Immutable historical authority snapshots |
| BUILD-R-M-0173 | planned | Fine-grained backend and database authorisation |
| BUILD-R-M-0174 | planned | Protect sensitive records by least privilege and site |
| BUILD-R-M-0175 | in-progress | Audit sensitive reads, exports and critical changes |
| BUILD-R-M-0176 | planned | Controlled hashed evidence and signed access |
| BUILD-R-M-0177 | planned | Encryption, secure sessions, validation and safe logs |
| BUILD-R-M-0230 | planned | No authority inferred from job title |
| CUST-002 | in-progress | Implement owner relationship lifecycle commands |
| CUST-003 | in-progress | Implement owner invitations and sign-in |
| CUST-004 | in-progress | Implement curated owner status and vehicle API |
| CUST-005 | planned | Implement protected owner document delivery |
| CUST-006 | in-progress | Build approved-owner dashboard and workspace choice |
| AUTH-002 | in-progress | Use shared identity provider for email-or-username/password fallback |
| AUTH-003 | planned | Use Google sign-in through the central OIDC broker |
| AUTH-004 | in-progress | Use central passkeys with user verification required |
| AUTH-005 | in-progress | Build the VMMS entry and central sign-in experience |
| AUTH-006 | planned | Use explicit identity linking and protected account recovery |
| IDP-003 | planned | Move platform sign-in to the shared identity service |
| IDP-004 | planned | Audit and integrate remaining authenticated products |
| IDP-005 | in-progress | Verify shared identity security and revocation |
| IDP-006 | planned | Prove production identity operations and recovery |
| AUTH-011 | in-progress | Build audited Operator account administration |
| BUILD-AUTH-PROVISIONING-001 | in-progress | Build isolated shared-auth provisioning API and invitation lifecycle |
| BUILD-MANAGED-IDP-001 | planned | Prove managed identity capability and policy fit |
| BUILD-MANAGED-AUTH-001 | planned | Build the Vercel shared auth site and managed provisioning adapter |
| BUILD-MANAGED-JOBS-001 | planned | Replace resident workers with bounded outbox and queue handlers |

### P04 · 22 entries

| Ticket | Status | Scope |
|---|---|---|
| F-008 | in-progress | Build responsive shell and accessible controls |
| F-011 | in-progress | Implement saved drafts with explicit recovery state |
| BUILD-R-M-0017 | in-progress | Accessible responsive role queues |
| BUILD-R-M-0022 | planned | Advisor scope and restricted technical authority |
| BUILD-R-M-0054 | in-progress | Customer, vehicle, ownership and contact history |
| BUILD-R-M-0055 | planned | Capacity-aware appointments and arrival states |
| BUILD-R-M-0056 | in-progress | Intake complaints, condition, keys and custody evidence |
| BUILD-R-M-0057 | planned | Attributable communication and customer approval timeline |
| BUILD-R-M-0058 | planned | Roadside recovery, charges and custody transfer |
| BUILD-R-M-0164 | planned | Advisor daily workbench |
| BUILD-R-M-0181 | in-progress | Accessibility, currency, timezone and print reliability |
| BUILD-USER-003 | implemented | Ship the responsive web application first |
| BUILD-USER-004 | implemented | Use saved drafts before full offline operation |
| BUILD-USER-005 | planned | Document desktop, tablet and mobile OS support |
| ENTRY-002 | planned | Build neutral public sign-in entry |
| RESP-002 | in-progress | Create and inspect art-directed image variants |
| RESP-003 | in-progress | Implement responsive image selection and layouts |
| VISUAL-001 | deferred | Apply restrained semantic color accents in a later design pass |
| BUILD-USER-031 | in-progress | Use plain language on user-facing screens |
| BUILD-USER-035 | implemented | Add optional VIN barcode scanning to service-advisor intake |
| BUILD-USER-038 | in-progress | Capture service requests and customer callbacks |
| BUILD-USER-040 | in-progress | Simplify role-based screens and next actions |

### P05 · 27 entries

| Ticket | Status | Scope |
|---|---|---|
| BUILD-BR-05 | planned | Safety holds block affected release |
| BUILD-BR-12 | planned | Block unsafe equipment and assess historical work |
| BUILD-BR-15 | planned | Assigned document approval is required |
| BUILD-R-M-0019 | planned | Approved model-specific safety instructions |
| BUILD-R-M-0044 | planned | Emergency cases do not authorise repair |
| BUILD-R-M-0048 | in-progress | Controlled document metadata and revision lifecycle |
| BUILD-R-M-0049 | planned | Only effective SOPs used in work instructions |
| BUILD-R-M-0051 | planned | Audits, findings, CAPA and independent closure |
| BUILD-R-M-0052 | planned | Linked risk, incident, escalation and review actions |
| BUILD-R-M-0072 | planned | Scoped EV and HV privileges, permits and supervision |
| BUILD-R-M-0073 | planned | Gated approved model-specific instructions |
| BUILD-R-M-0074 | planned | Battery quarantine and specialist acceptance |
| BUILD-R-M-0075 | planned | Emergency contacts, shift cover, drills and response |
| BUILD-R-M-0076 | planned | Unsafe vehicle and asset holds block release |
| BUILD-R-M-0097 | planned | Asset register and commissioning acceptance |
| BUILD-R-M-0098 | planned | Calibration expiry and historical job impact |
| BUILD-R-M-0099 | planned | Critical equipment pre-use checks and quarantine |
| BUILD-R-M-0100 | planned | Equipment maintenance, custody and disposal records |
| BUILD-R-M-0101 | planned | Facility issue ownership and technical acceptance |
| BUILD-R-M-0133 | planned | Safety hold and permit contract |
| BUILD-R-M-0138 | planned | Document and quality record contract |
| BUILD-R-M-0170 | planned | Compliance and authorisations workbench |
| BUILD-R-M-0229 | planned | No generic HV isolation instructions |
| BUILD-R-U-0073 | planned | Attachment validation and malware quarantine |
| BUILD-USER-041-VEHICLE-LEARNING-001 | in-progress | Build staff vehicle identification learning and assessment |
| E19 | in-progress | Staff vehicle learning and interim guidance |
| BUILD-MANAGED-EVIDENCE-001 | planned | Build private R2 transport and managed malware acceptance |

### P06 · 5 entries

| Ticket | Status | Scope |
|---|---|---|
| BUILD-R-M-0008 | planned | Version configurable business identity and commercial settings |
| BUILD-R-M-0016 | planned | Implement standards and approval-policy configuration |
| BUILD-R-M-0032 | planned | Constrain management actions to current delegation |
| BUILD-R-M-0145 | planned | Block approval against unapproved rates and limits |
| BUILD-R-M-0179 | planned | Enforce retention, legal holds and protected exports |

### P07 · 5 entries

| Ticket | Status | Scope |
|---|---|---|
| BUILD-HIST-03 | implemented | Publish historical import templates and field mapping |
| BUILD-HIST-07 | in-progress | Stage, validate and quarantine historical imports |
| BUILD-HIST-08 | in-progress | Dry-run and reconcile historical import batches |
| BUILD-HIST-10 | planned | Recover or reverse historical imports safely |
| BUILD-HIST-11 | planned | Verify historical imports on representative data |

### P08 · 86 entries

| Ticket | Status | Scope |
|---|---|---|
| EVID-007 | in-progress | Attach scanned evidence to work orders with recoverable staff workflow |
| BUILD-BR-01 | planned | One controlling work order per visit |
| BUILD-BR-02 | planned | Repair scope requires valid authorisation |
| BUILD-BR-04 | planned | Enforce required independent critical QA |
| BUILD-BR-06 | planned | Separate technical and commercial evidence |
| BUILD-BR-10 | planned | Inconclusive diagnosis retains disposition and risk |
| BUILD-BR-11 | planned | Require compatible traceable part fitment |
| BUILD-HIST-01 | in-progress | Inventory historical clients, customers, vehicles and work |
| BUILD-HIST-02 | planned | Define client, customer and vehicle ownership mapping |
| BUILD-HIST-04 | planned | Map job, task and completion status without invented approval |
| BUILD-HIST-05 | planned | Preserve historical evidence and unknown authority |
| BUILD-HIST-06 | planned | Deduplicate historical identities and preserve aliases |
| BUILD-HIST-09 | planned | Approve and audit historical batch commits |
| BUILD-R-M-0015 | in-progress | Preserve inconclusive diagnosis and evidence |
| BUILD-R-M-0023 | in-progress | Qualified workload allocation and escalation |
| BUILD-R-M-0024 | planned | Supervised technician and trainee actions |
| BUILD-R-M-0026 | planned | Independent quality inspection authority |
| BUILD-R-M-0027 | planned | Named release authority cannot bypass holds |
| BUILD-R-M-0028 | planned | Parts duties with separate purchase and fitment approval |
| BUILD-R-M-0035 | in-progress | G1 evidence and controlling work order |
| BUILD-R-M-0036 | in-progress | G2 diagnostic consent, scope and approval evidence |
| BUILD-R-M-0037 | in-progress | G3 evidence, privilege and technician declaration |
| BUILD-R-M-0038 | planned | G4 independent verification and release |
| BUILD-R-M-0041 | planned | Separate work-order and task state machines |
| BUILD-R-M-0043 | planned | Scope changes supersede approvals explicitly |
| BUILD-R-M-0060 | planned | Complaint and task lines linked to evidence |
| BUILD-R-M-0061 | in-progress | Diagnostic capture and explicit certainty |
| BUILD-R-M-0062 | planned | Diagnostic limits and task-payer estimate approvals |
| BUILD-R-M-0063 | planned | Dispatch checks privilege, equipment and approved scope |
| BUILD-R-M-0064 | planned | Unexpected findings trigger scoped variation hold |
| BUILD-R-M-0066 | planned | Task checklists, instruction revisions, labour and parts |
| BUILD-R-M-0067 | in-progress | Immutable attributable technician declarations |
| BUILD-R-M-0068 | planned | Transaction-enforced independent inspection |
| BUILD-R-M-0069 | planned | Post-repair tests and honest complaint disposition |
| BUILD-R-M-0070 | planned | Named technical release and evidence locking |
| BUILD-R-M-0078 | planned | Part catalogue fitment and approved equivalents |
| BUILD-R-M-0079 | planned | Separate requisition, technical and PO approval |
| BUILD-R-M-0080 | planned | Receipts, lots, quarantine and stock movements |
| BUILD-R-M-0081 | planned | Fitted and removed critical-part traceability |
| BUILD-R-M-0082 | planned | Reorder, backorder, stock count and supplier issues |
| BUILD-R-M-0130 | in-progress | Canonical work order, visit, gate and linked records |
| BUILD-R-M-0134 | planned | Material transaction contract |
| BUILD-R-M-0136 | planned | Inspection and technical release contract |
| BUILD-R-M-0143 | planned | Independent inspection survives role overlap |
| BUILD-R-M-0148 | planned | Throughput counts G5-closed work orders |
| BUILD-R-M-0165 | in-progress | Technician assigned-task workbench |
| BUILD-R-M-0166 | in-progress | Technical lead review workbench |
| BUILD-R-M-0167 | planned | QA and release workbench |
| BUILD-R-M-0168 | planned | Parts counter workbench |
| BUILD-R-M-0180 | in-progress | Backup, restore, staging, recovery and monitoring |
| BUILD-R-M-0183 | planned | Discover and preserve applicable integrations |
| BUILD-R-M-0184 | planned | Traceable diagnostic uploads and indexed metadata |
| BUILD-R-M-0185 | planned | Historical exports preserve IDs and revisions |
| BUILD-R-M-0196 | planned | Launch, management acceptance and 30-day audit |
| BUILD-R-M-0227 | planned | Preserve business identifiers and accounting links |
| BUILD-R-U-0080 | planned | Unknown historical approvals remain unknown |
| BUILD-R-U-0081 | planned | Controlled pilot flags and relevant regression |
| BUILD-R-U-0082 | planned | Representative historical-import rehearsal |
| BUILD-R-U-0083 | planned | Recovery preserves accepted new records |
| BUILD-USER-006 | planned | Review the production subdomain and entry points |
| BUILD-USER-015 | in-progress | Import historical maintenance backlog after inventory |
| S-002 | implemented | Add C02 and planned tasks to one draft work order |
| BUILD-USER-026 | in-progress | Model paying client, reported vehicle owner and visit contact |
| BUILD-USER-027 | in-progress | Implement operations assignment and completion/release handoffs |
| BUILD-USER-028 | implemented | Generate client-sequenced powertrain booking references |
| BUILD-USER-030 | planned | Reconcile and remove synthetic operational data before pilot |
| ORG-003 | in-progress | Assign technicians and engineers through supervisor work plans |
| E18 | in-progress | Unified sales-to-service journey |
| BUILD-USER-039-WORK-HISTORY-001 | in-progress | Record attributed workshop actions and generate the Daily Service Report |
| BUILD-USER-039-CUSTOMER-UPDATES-001 | in-progress | Show linked customer contact history on the work order |
| BUILD-USER-043-CHECKLISTS-001 | in-progress | Implement pre-delivery PDI and work-order maintenance checklists |
| E20 | in-progress | PDI and model-specific maintenance checklists |
| BUILD-USER-043-TEMPLATE-001 | in-progress | Store exact effective PDI and maintenance template revisions |
| BUILD-USER-043-PREPARATION-001 | in-progress | Add a delivery-preparation record separate from completed delivery |
| BUILD-USER-043-DELIVERY-PDI-001 | planned | Add a context-approved pre-delivery PDI under preparation |
| BUILD-USER-043-INSTANCE-001 | implemented | Create routine-maintenance checklist instances on real work orders |
| BUILD-USER-043-OUTCOMES-001 | in-progress | Record reasoned checklist outcomes and correction history |
| BUILD-USER-043-REVIEW-001 | in-progress | Route checklist work and record separate review decisions |
| BUILD-USER-043-REPORT-001 | in-progress | Generate purpose-built staff and approved client checklist reports |
| BUILD-USER-043-UI-001 | in-progress | Build accessible checklist screens for workshop roles |
| BUILD-PARTS-SUPPLIER-SITE-ASSOCIATION-001 | planned | Associate existing suppliers with a service site |
| BUILD-PARTS-CATALOGUE-PROPOSAL-001 | planned | Record versioned part catalogue proposals |
| BUILD-PARTS-RECEIPT-QUARANTINE-001 | planned | Record goods receipts as unavailable quarantined stock |
| BUILD-USER-043-ACTIVATION-001 | planned | Keep checklist activation blocked until controlled sources and authority are ready |
| BUILD-USER-047-REQUEST-ENTRY-001 | in-progress | Accept customer and third-party requests for typed workshop work |
| BUILD-USER-047-INSPECTION-TYPES-001 | planned | Handle PSAI and Service Centre PDI as distinct workshop jobs |

### P09 · 44 entries

| Ticket | Status | Scope |
|---|---|---|
| BUILD-BR-07 | planned | Separate coverage from payer allocation |
| BUILD-BR-08 | planned | Alternative payer or write-off for zero customer charge |
| BUILD-BR-09 | planned | Recovery receipt requires reconciled payment |
| BUILD-BR-14 | planned | Prevent unauthorised financial self-approval |
| BUILD-BR-16 | planned | Protective action is independent of billing approval |
| BUILD-R-M-0014 | planned | Separate customer charge from centre cost |
| BUILD-R-M-0025 | planned | Technical lead review without implied finance or QA grants |
| BUILD-R-M-0029 | planned | Warranty support without unilateral liability decisions |
| BUILD-R-M-0030 | planned | Finance duties constrained by named limits |
| BUILD-R-M-0039 | planned | G5 commercial closure and receivables |
| BUILD-R-M-0084 | planned | Warranty representations and causation evidence |
| BUILD-R-M-0085 | planned | Separate proposed and approved cost-line payer |
| BUILD-R-M-0086 | planned | Explicit charges, recharge and approved exceptions |
| BUILD-R-M-0087 | planned | Rework cause, cost and responsible budget |
| BUILD-R-M-0088 | planned | Independent recovery claim and receipt tracking |
| BUILD-R-M-0089 | planned | Payer disputes cannot override customer rights or safety |
| BUILD-R-M-0103 | planned | Approved configurable rates, tax and currency |
| BUILD-R-M-0104 | planned | Task and case costs, margin and cost centres |
| BUILD-R-M-0105 | planned | Invoices, payer ledgers, receivables and reconciliation |
| BUILD-R-M-0106 | planned | Defined daily operational and safety indicators |
| BUILD-R-M-0107 | planned | Review scorecards with source drill-down and export |
| BUILD-R-M-0135 | planned | Coverage, payer and recovery contract |
| BUILD-R-M-0149 | planned | WIP uses state, hold and ageing |
| BUILD-R-M-0150 | planned | Turnaround uses G1 to G5 duration |
| BUILD-R-M-0151 | planned | Utilisation uses available scheduled time |
| BUILD-R-M-0152 | planned | Labour efficiency requires standard hours |
| BUILD-R-M-0153 | planned | First-time fix uses configured return window |
| BUILD-R-M-0154 | planned | Rework cost uses approved direct costs |
| BUILD-R-M-0155 | planned | Dealer receivables separate unapplied collections |
| BUILD-R-M-0156 | planned | Parts fill rate exposes backorders |
| BUILD-R-M-0157 | planned | Diagnostic quality respects documented exclusions |
| BUILD-R-M-0158 | planned | Release compliance exposes exceptions |
| BUILD-R-M-0159 | planned | HV authority coverage by model, system and site |
| BUILD-R-M-0160 | planned | Complaint metrics use configured expectations |
| BUILD-R-M-0161 | planned | Stock variance uses count approval |
| BUILD-R-M-0169 | planned | Warranty and payer workbench |
| BUILD-R-M-0171 | planned | Management operational workbench |
| BUILD-R-M-0228 | planned | No presumed warranty coverage or customer liability |
| BUILD-USER-029 | planned | Gate collection and delivery on settlement or authorised guarantee |
| BUILD-USER-039 | in-progress | Connect task execution, sign-offs and handover |
| BUILD-USER-039-SOURCE-REPORT-001 | in-progress | Capture structured source reports before Operations review |
| BUILD-USER-044-MANUAL-FINANCE-001 | deferred | Build invoice, external payment verification, receipt and client email workflow |
| E21 | deferred | Manual invoice, payment verification and receipt |
| BUILD-USER-044-INVOICE-PREVIEW-001 | in-progress | Build a source-backed non-issuable invoice preview |

### P10 · 2 entries

| Ticket | Status | Scope |
|---|---|---|
| BUILD-R-M-0031 | planned | Records and HR duties preserve privilege history |
| BUILD-R-M-0091 | planned | Employee profile distinct from task privilege |

### P11 · 0 entries

See the December task above.

### P12 · 0 entries

See the December task above.

### P13 · 19 entries

| Ticket | Status | Scope |
|---|---|---|
| BUILD-R-M-0186 | in-progress | SOP-to-validation mapping |
| BUILD-R-M-0187 | planned | Legacy aliases and approved canonical names |
| BUILD-R-M-0188 | planned | Group document register into coherent workflows |
| BUILD-R-M-0191 | planned | Discovery audit and change-control evidence |
| BUILD-R-M-0192 | planned | Traceable core-controls pilot |
| BUILD-R-M-0193 | planned | Safety and QA pilot with named authority |
| BUILD-R-M-0194 | planned | Commercial-recovery and warranty pilot |
| BUILD-R-M-0195 | planned | Asset, training and governance readiness |
| BUILD-R-M-0226 | planned | Justified implementation-neutral technology choices |
| BUILD-R-M-0231 | planned | Software launch is not operational certification |
| BUILD-R-M-0233 | planned | Traceability, as-built map, dictionary and manuals |
| BUILD-R-M-0234 | planned | Source reconciliation and management issue decision |
| BUILD-R-U-0111 | planned | Working implementation with policy and automated checks |
| BUILD-USER-001 | implemented | Build VMMS from scratch with controlled reuse |
| BUILD-USER-009 | in-progress | Maintain the completion goal with test evidence |
| BUILD-USER-010 | planned | Use agents and skills against one plan |
| BUILD-USER-011 | deferred | Evaluate Smart POS patterns selectively |
| BUILD-USER-036 | in-progress | Stage showroom delivery records with provenance and review flags |
| BUILD-USER-037 | deferred | Link sales delivery and PDI to vehicle history |

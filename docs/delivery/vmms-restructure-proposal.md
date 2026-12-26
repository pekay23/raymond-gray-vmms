# Raymond Gray VMMS restructuring proposal

**Approved for implementation by the owner · source snapshot b0ff8b5 plus local worktree · delivery in progress**

## Recommendation

Keep the current VMMS database, shared sign-in, command API and useful workshop capabilities. Rebuild the everyday staff journey around one job and one clear next action. Finish a complete service visit before expanding the new experience to partner work and insurance assessments. Include cost and finance events from the first visit.

A service advisor should be able to answer three questions without calling anyone. Where is the vehicle? Who needs to act next? What has the payer authorised? A technician should be able to answer a different question immediately. What can I safely do now?

| Choice | Benefit | Cost and risk | Decision |
| --- | --- | --- | --- |
| Start again | Freedom to design a smaller first screen | Reimplement scoping, evidence, consent, history, grants and command replay. Requires data conversion and two systems to validate. Does nothing to settle pay rules. | Reject unless an isolated trial shows the core cannot enforce the new ownership model. |
| Simplify menus and resume the old pilot | Least initial change | Leaves unfinished closure, partner scheduling and finance untouched. Adding all four briefs to the same page would increase navigation work. | Use only for quick improvements. |
| Replace one journey at a time | Staff can compare old and new views over the same records. Each change can be withdrawn independently. | Requires disciplined API boundaries and temporary support for old links. | **Recommended.** Retire an old view after equivalent permissions, accessibility, reports and staff acceptance are demonstrated. |

**Owner direction** — the full plan is approved for implementation. The specific management policy choices listed below still need recorded values before the relevant financial or safety actions can be activated.

## What the repository establishes

The [system design](../architecture/system-design.md), [delivery plan](implementation-plan.md) and [pilot](operational-workshop-pilot-agent-plan.md) centre on a single-site workshop. The December documents expand that model to on-demand work across organisations. The new unit of coordination should be a customer engagement. A visit still has exactly one controlling work order.

| Evidence | Finding | Proposed action |
| --- | --- | --- |
| [Today](../../apps/web/src/pages/today.tsx), [navigation](../../apps/web/src/workspace-navigation.ts), [assigned work](../../apps/web/src/pages/my-assigned-tasks.tsx) | Role queues and personal tasks already exist. Combined roles can span several areas. | Keep the queues. Merge duplicate prompts by job and action. Show the active organisation, site and capacity. |
| [Job page](../../apps/web/src/pages/work-order.tsx), [section targets](../../apps/web/src/work-order-workflow-navigation.ts), [prior screenshot](../verification/work-plan-resume-2026-11-18/team-lead-work-plan-desktop.png) | The 1,659-line page combines complaints, tasks, findings, holds, history and gates. Five next actions jump to headings. The archived example shows a reassignment form even after assignment. | Keep keyboard focus and links. Show the current assignment as a summary and reveal reassignment only on request. Open the current task directly. |
| [Workflow](../../apps/api/src/work-order-workflow-context.ts), [closeout](../../apps/api/src/work-order-closeout-path.ts) | Operations review, lead allocation, planning, handoff and supervised work are represented. Supervisor completion, lead release and Head inspection explicitly return unavailable. | Keep blockers. Complete grant, instruction, evidence and inspection checks before enabling commands. Clarify internal movement versus final customer release. |
| [Approvals](../../apps/api/src/work-order-scope-responses.ts), [allocations](../../apps/api/src/work-order-task-allocations.ts), [evidence](../../apps/api/src/evidence.ts) | Current repair proposals require estimates. Existing task assignment and evidence handling provide useful foundations. I found no equivalent full partner reservation and settlement flow. | Extend existing IDs and approvals. Add time-bound bookings and auditable sharing. |
| [Commands](../../apps/api/src/commands.ts), [database](../../apps/api/src/db.ts), [routes](../../apps/api/src/routes.ts), [web client](../../apps/web/src/api.ts) | Scoped commands already record events, receipts and outbox entries. Route registration and client contracts span 896 and 1,111 lines respectively. | Preserve transactional behaviour. Split by business operation as each area changes. Keep one deployment and contract tests. |
| [Pilot boundary](../../apps/api/src/pilot-modules.ts), [finance drafts](../../apps/api/src/finance-configuration.ts), [money](../../apps/api/src/commercial-money.ts) | Finance setup and Sales are test-only. Exact arithmetic and draft configuration exist. A draft cannot authorise prices. | Keep Sales separate. Introduce checked effective settings and invoice issuance under explicit grants. Simply opening the pilot routes would be insufficient. |

The [requirements](../requirements/requirements.json) and [tasks](tasks.json) are dated 20 November 2026. They record 260 requirements with 6 verified and 744 tasks with 108 verified. These are evidence counts, not a completion percentage. For example, BR-01 remains planned even with an existing work-order journey. Reconcile source, tests and acceptance before changing statuses.

**Checks for this review.** Node 26.15.1 with the installed API tsx loader passed 7 API unit tests across commercial-money, pilot-modules and work-order-closeout-path and 21 web unit tests across workspace-navigation, work-order-workflow-navigation and drafts. [Prior browser evidence](../verification/work-order-next-action-navigation-2026-11-20.md) records synthetic local checks. This review did not rerun browsers, the full build, PostgreSQL integration, storage scanning, production or staff UAT. Screen friction is a hypothesis to measure. The existing worktree includes package manager, image and deployment changes. Preserve and isolate these before any build work.

## Reading the five briefs together

The two December commercial files have identical extracted body text including tables. Treat them as one requirement set. Source keys below refer to sections in the supplied files. Document instructions are proposed product requirements. They do not authorise implementation, billing, payroll, external sharing or deployment.

| Source and sections | What changes | Existing anchors | Stage |
| --- | --- | --- | --- |
| A · Operating Remuneration Charges n Billing Model and RAYMOND GRAY Sofware build Add on 7 Dec §§1–10, 20–26, 32 | Booking, referrals, dispatch, job cards, authorised time, quote versions, costs and verified payments | E02–04, E06–07, E21, BR-01–09, R-M-0063, USER-044 | 1–3 |
| A §§11–19, 27–31, 33–36 | Casual engagements, private HR, collective remuneration, budgets, exceptions and policy tests | E08, E10, BR-13–14, R-M-0105, R-M-0221 | 2–4 |
| B · Developer Addendum 16 Dec §§1–12 | Replaces combined tariff, adds facilities, independent work, shared reservations, recovery, private jobs and claims | E01, E04–05, E08–10, E16–17 | 1–3 |
| C · Operational Financial Management §§1–11 | Events, cost centres, cash, commitments, period controls and workshop pay scenario | E10, E21, BR-06–09, USER-044 | 1–4 |
| D · EV Assessment §§1–6 | Insurer referral, structured assessment, independent decisions, signed reports and post-repair verification | E03–05, E09, E11, E16, BR-02–05, BR-10, BR-16 | 2, 5 |

Keep the master [G1–G5 rules](../sources/master.md), history, owner access, warranty, inventory, controlled procedures, training, equipment, audit, accessibility and recovery commitments. Sequence them by dependency. Do not silently close the remaining backlog. E19 learning and E20 checklists may support work without conferring authority. Preserve the E15 import track and unknown historical decisions. Defer public marketplace, subscriptions, automated matching, GPS tracking, advanced insurer imports and external licensing. Keep native rollout on its existing separate track.

### Decisions with financial consequences

All figures below are **GHS test examples**, subject to approved effective versions.

* B §6 explicitly replaces A's combined 500 fee and four associated results. Routine attendance stays 250 plus approved package or labour. Repair 400 and roadside 650 each include one person-hour. Additional authorised labour is 300 per person-hour. Authorised diagnostics cost 600 once per visit. Keep staff time separate from billable time. Capture equipment ID, operator, scans and consent.
* A §§12–14 defines 1,500 base plus an equal share capped at 3,500 per eligible permanent technician, total 5,000. B retains that scheme. C §§4–5 models four workshop technicians at 3,000–4,000 each, then a manager at 15,000–30,000 with a combined top-up ceiling of 19,000. **Model these as separate simulations.** Confirm whether C replaces A or applies to a separate team, and who participates where. Prevent overlapping eligibility.
* A requires a fully paid, verified, technically closed qualifying invoice. C separates earned entitlement, collection and available funds. Track potential contribution, eligible amount, available cash, approved allocation and settlement separately. Never pay from a forecast. Decide whether eligibility is per job or invoice and how to handle multiple invoices. Prevent splitting from multiplying awards. No retroactive awards.
* USER-044 governs launch. Record externally verified payments and allocations. No gateway. An initial payment requirement needs an approved advance/deposit record before dispatch, reconciled once against the later checked invoice. Confirm numbering and documentation before enabling. A guarantee can permit departure only under the approved policy. It never proves receipt.
* The referenced Raymond_Gray_Live_Workshop_Operational_Model.xlsx was outside the supplied set and was not found in the repository or local Downloads by name. Treat C §11 as provisional test data until workbook formulas, period cutoffs and rounding reconcile.

## Proposed experience

Retain the approved logo, workshop photography, typography and visual direction. These are functional layouts for review. Any new artistic direction needs separate concrete concepts and owner approval.

**Concept A · Task first, recommended for field staff.** Today opens the next assigned task in one action. On a phone, keep the vehicle, location when authorised, safety state and next step visible. Put findings, time, photos and parts beside that task. Place the wider job history behind a link. Prioritise urgent safety actions over commercial prompts.

**Concept B · Queue and detail, recommended for dispatch.** On a wide screen keep a filtered queue on the left and the selected job on the right. Preserve selection and scroll after a decision. Show time conflicts and missing qualifications before assignment. Collapse to list then detail on phones. Both concepts use the same record and commands.

### What a roadside job would look like

| Moment | What the person sees | What changes |
| --- | --- | --- |
| Advisor opens New booking | Search by phone, registration or VIN. Confirm the match, payer, location, mobility and risks. Pick roadside assistance. | Save one request and show the 650 quote with one included person-hour. A second customer at this location gets a separate reference and price. |
| Dispatcher opens Ready to assign | Payer approval and any required advance confirmed. See eligible staff, facility capacity and reasons for exclusions. | Reserve the person, travel interval and equipment. A referral gives no priority. |
| Technician opens My work | “Arrived” then “Record findings”. Near the allowance, offer “Request extra time” and “Request recovery”. Always offer “Stop and escalate”. | Record actual time. One extra authorised hour revises the example total to 950. A refusal leaves the additional amount unbillable. |
| Customer requests a tow while the technician does the same | Both see the same recovery request and destination proposal. | Confirm quote, method, restrictions, custody and handover. Free the original technician only after safe handoff. The case stays open. |
| Advisor returns to Today | “Waiting for workshop estimate” with named owner and last update. | Link a distinct workshop visit and fresh repair approval. Preserve the roadside charge and evidence. |

### Navigation and interaction rules

* **Today** groups urgent holds, work needing me, scheduled work and waiting on others. Each row has a readable reference, vehicle, next actor, blocker and one primary action. Avoid duplicate rows for combined roles. Return to the same queue after saving.
* **Jobs** unifies request, intake and work-order lookup. Keep callbacks available before a visit exists. The job header shows customer, vehicle, visit, custody and safety. Show Work, Approvals, Costs and History only as permitted. Keep all five gate details accessible. No universal progress percentage.
* **Schedule** serves dispatch and eligible partner managers. **Money** serves invoice checks, receipts, claims, exceptions and management reports. **Me** holds private statements, training, leave and availability. Keep account administration, settings, learning and procedure search available to the appropriate users. Preserve the Operator-only landing.
* Use short actions, plain language and specific recovery guidance. For example, “Repair paused. The payer approved diagnosis only. Send the revised estimate.” Show who must act when the viewer cannot resolve a block. Show loading, no work, offline, failed upload, denied and stale-version states. Save drafts by account and site, distinguish local from accepted evidence and never sign or settle offline. Compare changed fields on reconnect before resubmitting.
* Staff trials should compare existing and proposed journeys using the same synthetic jobs. Measure time, wrong turns, repeat entry, assistance, misread statuses and recovery after interruption. Proposed targets are one selection to resume assigned work, no retyping known customer or vehicle data, at least 90% unaided completion of routine scenarios and zero unsafe or unauthorised transitions. Record sample sizes and raw outcomes by role. Test keyboard, screen reader, touch, 320px width, 200–400% zoom, reduced motion, weak connectivity and print.

## Backend and data design

Keep React, Fastify and PostgreSQL. Start by separating the job page into a stable summary, one active operation and on-demand history. Extract corresponding route groups and typed client calls incrementally. Keep current URLs and API contracts compatible. Derive next action, responsible actor, reason and permitted commands on the server. Recheck every command at execution. Load heavy evidence and history on demand. Measure query counts and response times before adding indexes or caches.

| Boundary | Proposed records or extensions | Invariant |
| --- | --- | --- |
| Booking and workshop | Engagement → linked visits → one controlling work order per visit → complaints, tasks, assignments and evidence. Link recovery and later repair by case ID. | Use existing request, party, VIN and job IDs. Multiple providers within one visit get scoped assignments. A genuinely new visit gets another work order. Confirm visit boundaries in stage 0. |
| Network | Person, affiliation, independent approval, employer restrictions, insurance, capability, facility capacity, offer, reservation, engagement capacity and payee snapshot | One technical identity. Separate facility, bay, tool and individual availability. No automatic account link by email. |
| Commercial | Effective rate revisions, quote lines, payer decisions, approved time, actual time, cost lines, stock issues, returned parts, invoices, payment evidence, allocations, receipts and corrections | Snapshot scope, currency, rates, rounding and approvers at authorisation. One source per posting. Keep customer price, provider cost and payroll distinct. |
| Finance and people | Unit, cost centre, budget, period, journal entries, liabilities, payroll policy, eligibility events, allocation run, approved statement and settlement | Trace each amount to its source. Use exact minor units. Period locks require reasoned corrective entries. Keep confidential HR records separate from operational permissions. |
| Assessment | Referral, versioned template, component results, evidence, scenarios, engineer review, issued snapshot, insurer decision and verification | Never overwrite issued reports. A correction creates a signed revision, reason and controlled supersession notice. |

**Reservation race.** Use a restricted scheduling service with a shared person identifier and scoped opaque busy intervals. Ordinary tenant queries only see permitted availability. Within one PostgreSQL transaction lock resources in stable order, recheck offer version, training, restrictions, travel, capacity and active authority, and enforce non-overlap for confirmed intervals with a database constraint. Return a conflict and refreshed options to the losing request. Release, cancellation or reassignment must record the reason and recompute eligibility. Test simultaneous facility and independent requests using separate connections.

**Transactions and privacy.** Shared Auth establishes identity. VMMS resolves current organisation, site, membership, grants and assignment. Apply tenant filters and database policies. Expose only explicit, revocable assignment projections for shared jobs. Never grant broad access to the originating tenant. Recheck grants before replay, reject stale versions, and atomically persist each change, decision snapshot, event, idempotency receipt and outbox record. Deduplicate downstream consumers by event and business reference. Test revoked links, exports, attachments, previews, logs and background workers as well as screens.

### Who can do what

| Person | Permitted work with current authority | Boundary |
| --- | --- | --- |
| Advisor or technician on admin duty | Register, quote, follow up, prepare invoice if granted | No implied payment verification, payroll or self-approval |
| Dispatcher, lead and supervisor | Offer, assign, plan, supervise and review within scope | No override of restrictions, holds or independent inspection |
| Assigned technician | Record time, observations, evidence, request changes and stop work | No automatic repair consent or self-inspection of critical work |
| Independent inspector and release signatory | Inspect and sign the applicable decision with current grants | Preserve required separation and evidence even with multiple roles |
| Partner manager | Accept or decline RG work, allocate own personnel, submit claims, manage permitted private jobs | Only assigned RG scope and own rates. RG routine users cannot see private partner business |
| Independent technician | View approximate offer, duration and compensation, accept or decline, view own earnings and disputes | Precise location and necessary contact only after assignment |
| Customer or delegated payer | View permitted progress, quote, revisions, decision, invoice and receipt | Ownership alone does not establish payment authority |
| Engineer and insurer | Engineer reviews and signs. Insurer views own approved referrals and records insurer decision | No automatic technical clearance, settlement or access to other cases |
| Finance, payroll and management | Separate preparation, checking, reconciliation, policy approval, period lock and reporting grants | No financial self-approval. Employees see only their statements. Operator access grants no business authority |

### Complete the five gates

1. **G1** records custody, identity, concerns, condition, mileage or charge and triage. Unsafe or unknown conditions trigger the appropriate restrictions. Preserve authorised protective action independently of billing.
2. **G2** separates diagnosis from repair. Bind exact scope, estimate version, payer response and technical approval. Changed scope or time requires a fresh decision.
3. **G3** checks instructions, competence, supervision, tools, calibration, parts, evidence and declarations. Capture actual effort even when it cannot be billed.
4. **G4** checks outstanding faults, independent inspection when required, tests, risk disposition and current release authority. Internal movement is a distinct controlled event. Resolve the existing Head inspection sequence before enabling release. Payment cannot clear a hold.
5. **G5** requires checked invoice, payer allocation, reconciled payment or specifically authorised guarantee, handover acknowledgement and prior G4. Keep outstanding debt visible. Assignment completion, job closure, payment and partner settlement each have separate status.

### Finance and reporting

Track pipeline on quote acceptance, work in progress on opening, stock and direct costs on issue or service, revenue and receivables under approved recognition rules, cash on verified movement, and payroll liabilities on approval. Reconcile supplier invoices against prior commitments. Carry deposits, partial allocations, refunds, credits, reversals and opening cash separately. Exclude collected tax from earnings. Issue numbered receipts only for verified allocations. Send only approved revisions to verified recipients through an approved sender with retry protection.

Report workshop, mobile, roadside/recovery, partner network, parts and industrial units individually and consolidated. Separate capital, pre-opening, fixed and variable budgets. Allocate shared expenses once. Show earned revenue, receipts, debt ageing, cash, supplier and partner liabilities, gross profit, margin, incurred and committed overhead, operating result, break-even, target variance and payroll balances. Filter by unit, service, client, contract and period. Allow restricted exports and drill-through. Add outstanding approvals, response time, utilisation and exceptions. Do not count internal contributions as revenue or a second expense.

### EV and hybrid assessment

Start from referral, booking or job. Deduplicate by scoped claim and vehicle references with human review of uncertain matches. Record BEV, HEV, PHEV or EREV, incident, prior damage, configuration, OEM reference, assessor and instrument calibration. Capture structured condition, battery/HV, drivetrain, electronics, structural and other applicable component findings with notes, evidence, disposition, lead time and limitations. Allow satisfactory, defect, not tested, not applicable and inconclusive results. No preselected pass or invented technical thresholds.

Engineer review can return for evidence. Compare itemised repair options against sourced pre-loss value and net loss estimate using insurer methodology. Flag missing salvage, currency, dates or threshold. Keep technical recommendation, economic comparison and insurer decision independent. A revised estimate needs supplementary approval. Support assessment-only invoicing even if repair goes elsewhere.

**Report outline** — branded case and VIN, incident and safety status, findings by system, evidence references and limitations, component disposition, priced alternatives, recommendation, assessor and reviewer signatures, version and issue date, and an explicit statement reserving settlement and total-loss decisions to the insurer. Issue a separate post-repair verification report linked to approved work, required checks and qualified release. Use controlled sharing until portal access is proven. Track turnaround, holds, outstanding reviews, assessed versus actual costs, referral source, revenue and confirmed outcomes. Technical management must approve templates and report logic.

## Delivery and approval checkpoints

These are proposed work packages. The active tracker remains unchanged. Stages 1–5 describe the expanded first release, with separate readiness decisions for each capability.

| Stage | Deliverable and dependency | Evidence before proceeding |
| --- | --- | --- |
| **0 · Validate the design** | Isolate existing work. Reproduce the pilot locally with synthetic data. Reconcile package commands and migration baseline. Observe advisor, technician, dispatcher and finance journeys. Prepare both clickable layouts, a data mapping, permissions examples, tracker additions and an estimate based on measured gaps. | Owner chooses layouts and first pilot scope. Demonstrate an ordinary visit, rejected extra time and a blocked release. Review the staffing model and any required separation that could leave a small team stuck. No production changes. |
| **1 · One service booking** | After design approval, connect Today, booking, payer, versioned pricing, advance record, manual scheduling, cost events and one job summary. Define shared reservations and ownership before adding partner access. | One returning customer, one new referral at the same location, price history, duplicate submit, expired grant and unavailable team all behave correctly. |
| **2 · Finish one job** | Extend stage 1 through parts, evidence, inspection, checked invoice, verified payment, receipt, departure and reconciled cost-centre report. Complete authority and policy dependencies. | Prove both a complete routine service and a stopped unsafe job. Deny self-inspection, stale scope, missing evidence, invalid guarantee and premature handover. Reconcile every line to the job. First internal pilot candidate only. |
| **3 · Mobile and partner work** | Extend stages 1–2 with roadside recovery, facility and independent assignments, private partner work, claims, disputes, earnings and settlement. | Run B §10, concurrent double-booking and cross-tenant tests. Pilot one approved facility only after agreement and vetting. |
| **4 · Month-end** | Build on stage 2 postings and stage 3 payee rules. Add HR records, attendance, leave, qualifications, documents, weekly personal estimates, monthly approval, budgets and consolidated reports. | Reconcile both pay simulations independently, signed policy, workbook comparison, period lock, refund and restricted payroll exports before activation. |
| **5 · Assessment** | Reuse stages 1–2 and stage 3 sharing where applicable. Deliver internal forms, signed PDFs, decision history, standalone billing and post-repair report. | Run D §6 with incomplete HV results, costly but repairable case, revised scope, cross-insurer denial, assessment-only billing and blocked post-repair release. |
| **6 · Controlled rollout** | Train named users, publish role guides, rehearse recovery and reconcile approved records. Roll out by site and capability. | Staff UAT, security and restore evidence, financial reconciliation, owner release approval, monitored pilot and post-launch review. |

### Numerical and failure tests to retain

| Case | Expected result |
| --- | --- |
| Repair / roadside, base → one extra authorised hour → diagnostic only added to base → two extra hours plus diagnostic | 400 / 650 → 700 / 950 → 1,000 / 1,250 → 1,600 / 1,850. Repeat scans add zero. |
| Routine one hour and parts | 250 + 300 = 550 before parts. Parts 1,000 plus eligible associated expenses 100 at 10% markup sell for 1,210. Keep supplier cost and override reason. No automatic markup on bay, recovery or external labour. |
| Casual and partner | Full day 100, half day or support call 50, two full days 200. Spread one day across jobs once. Duplicate claim creates no extra payable. One payee unless explicitly approved split. Partner-owned job contributes zero RG revenue or staff pot. |
| A contribution | Eligible service 150, repair 200. Partial, cancelled, unpaid or diagnostic-only zero under A. Mixed work at most one under initial rule. Three eligible technicians with 6,000 or 17,500 receive 3,500 or 5,000 total each. Zero eligible people produces no distribution. |
| C workshop simulation | Pot 0 / 4,000 / 19,000 gives listed monthly commitments 50,000 / 54,000 / 69,000. Excess retained under C. Excludes additional unpriced obligations. |
| Integrity | Duplicate notifications, failed delivery, stale offer, concurrent stock issue, grant revocation during sign-off, refunds after lock, period boundaries and offline replay leave attributable, balanced records. An unpaid recognised invoice increases receivables without cash. A partial receipt changes cash only by the amount collected. |

Retain all unaffected A §33 tests and the existing master acceptance suite. Test permissions via direct API calls, database policies, files, reports and UI. Use disposable PostgreSQL for concurrency, private storage and scanner integration for evidence, and actual supported devices for browser trials. Record failures and untested environments separately from passed tests.

### Migration and withdrawal

1. Inventory schema and current data relationships with approved access. Preserve existing identifiers, documents, source provenance, historical unknowns and policy snapshots. Rehearse on isolated data. Confirm a restorable backup and agreed recovery targets before external changes.
2. Add nullable relationships and new tables first. Backfill only deterministic links in restartable batches. Quarantine ambiguous joins. Compare counts, references, evidence hashes, payer balances and tenant boundaries. No inferred grants, historical charges or automatic pay accrual.
3. Compare read-only projections and dry-run financial results. Use one writer for each operation. Introduce site-specific switches with the old views still readable. Stop on incorrect balances, leakage, missed holds or duplicate postings.
4. Disable affected commands and workers, retain audit and pending deliveries, and revert to compatible views. Use reviewed compensating entries for posted events. Restore only under an authorised recovery plan with reconciliation of intervening writes. Retire legacy views after acceptance and rollback rehearsal.
5. Keep existing Vercel projects and shared Auth. Review isolated diffs, production settings without printing secrets, and migration scope separately. Any authorised future release must verify JSON API health, shared Auth redirect, frontend API reachability and stable production aliases. No live notifications during rehearsal.

### Decisions to record after approval

| Owner | Needed decision | Until resolved |
| --- | --- | --- |
| Operations and technical management | Visit boundaries, minimum staffing, scope of combined duties, supervision, controlled procedures, inspection sequence and EV signatories | Simulate affected actions and keep sign-offs closed |
| Commercial and finance | Tariff activation date, advance evidence, time rounding, extra faults during routine service, discounts, minimum markup, payer terms, taxes, numbering, financial authority and guarantee rules | Draft quotes and invoices only for unresolved policies |
| Network management | Facility modules, employer consent, insurance, restriction periods, internal rates, split pay, cancellation, expenses, eligibility and settlement terms | No real independent offers or partner claims |
| HR and finance | A versus C coverage, gross or net, proration, weekly cutoff, mixed, outsourced, warranty and complimentary jobs, deductions, excess, refunds, allocation priority, cash release, opening balances and effective date | Separate simulations and private test statements only |
| Owner | Stage 0 scope now, then design, implementation and release as separate decisions | Existing VMMS remains unchanged |

After authorisation, add open choices to the [review register](../decisions/review-register.md), append accepted decisions to the [decision trail](decisions.tsv), and link each new task to its source, owner, dependencies, negative tests and evidence. Reassess requirements separately from task status.

## Implementation checkpoint

The first code slice reduces the initial work-order page by collapsing the full job-stage list while retaining the current server-derived step and direct action link. A calculation helper covers the revised repair and roadside examples, caps additional labour at the authorised duration, and includes one diagnostic line per calculation. The eventual invoice service must enforce once per visit across revisions. It requires an effective rate version supplied by the caller. It is not connected to invoice issuance. Fractional minor units fail until a billing precision policy is approved.

The API pricing tests and API and web typechecks pass. Twenty-one targeted web tests pass through the installed Node loader. The repository's web test script currently fails because Bun cannot preload tsx in this worktree. No browser or PostgreSQL test has been run for this slice. The source tree still has unrelated pre-existing package, image and deployment modifications. Those were left untouched.

### Current build check

The work-order screen now shows the current action, paying client and reported hold count together at the top. It retains the server-derived action details and safety guidance. The full stage list is available on demand. The web test command was repaired to use the installed Node tsx loader. All 46 web unit tests, web typecheck, direct Vite production build, API typecheck and API build pass.

The full API suite was attempted. Its database-backed files stop at startup because MIGRATION_DATABASE_URL is absent in this environment. This is an environment fixture gap, not evidence that the database behaviours pass or fail. No database concurrency, browser UAT, production integration or staff acceptance is established by these checks.

## Cloudflare delivery update

The owner now directs GitHub Actions deployments to Cloudflare Workers or Pages only. The repository's current production API and its Vercel configuration remain existing infrastructure until a reviewed API Worker can provide the same authenticated PostgreSQL, evidence, command, and OIDC behaviour. The web client requires its Cloudflare Worker for same-origin API proxying, so the CI change targets the existing web Worker. This newer owner direction replaces the older Vercel deployment assumption for GitHub Actions. The web deploy remains gated while integration is checked.

Read-only checks found existing VMMS Workers in the connected Cloudflare account. The staging Worker has Cloudflare Access enabled. The current production API returns JSON health and redirects OIDC start to the shared Auth host. The current production frontend returns HTML and its API proxy returns JSON health. These checks describe the existing deployed version. They do not establish that this branch or the five new briefs have been released.

## Vehicle operations implementation checkpoint

The booking contract, signed envelope validator and migration 108 establish the proposed platform reference mapping. The live intake endpoint and platform delivery outbox still require integration and database testing. Migration 109 proposes incident links and a unique active recovery per incident. Runtime writes and recovery commands remain disabled pending implementation and verification.

The EV assessment helper validates explicit finding outcomes and computes net loss only when values are supplied. It has no signing, report generation or billing route. Its unit tests pass. The remuneration helper simulates both schemes using supplied rosters and amounts. It does not calculate eligibility from invoices or approve payroll. The attached vehicle operations brief identifies the mobile and workshop schemes separately.

The rate card migration, incident schema and booking mapping have not been executed against PostgreSQL in this environment. All affected requirements remain open until the corresponding commands, permissions, browser journeys and database tests have evidence. Review the migration foreign keys and runtime policies against the deployed schema before applying them.

### Booking intake implementation

The guarded POST endpoint now accepts signed platform deliveries when the server has an explicit key, organisation, site and actor configured. It checks the actor's current intake grant, maps the external ID to one request, and records delivery, audit, receipt and outbox rows in the transaction. Unsupported service categories and changed revisions require review. The platform contract documents the wire format and status exchange.

Command tests use a stub database and cover transaction writes and inactive actors. Envelope tests and API typecheck pass. Real database replay, concurrent delivery, access policies, route integration and platform outbox tests remain pending. No credentials or grants were created.

### Further implementation

Added a guarded recovery proposal command and route, with grant snapshots and duplicate protection. Partner reservation groundwork includes a PostgreSQL exclusion constraint and a command that remains unexposed until qualification, employer restrictions, travel and equipment checks are integrated. Staff transfer review is available through the service requests panel and scoped read endpoint. Payment reconciliation and remuneration eligibility have calculation tests. EV case schema and structured validation are in place, with report issuance and insurer access still open.

The [technical instruction and inspection contract](../architecture/task-instruction-and-inspection-contract.md) identifies the management decisions required for safe closeout. The full technical release path remains blocked.

Web typecheck, 46 web unit tests, Vite build, API typecheck and 20 targeted API unit tests passed. The local PostgreSQL image download stalled and was cancelled. Migration execution, real concurrency, browser acceptance and full API integration remain unverified. No release has been committed or deployed.

### Local database verification update

A temporary PostgreSQL 18.6 instance successfully ran the API suite with 200 passing and one optional scanner/storage integration skipped. Real database tests cover concurrent platform retries and overlapping reservation inserts. The earlier statements about unavailable PostgreSQL describe prior checkpoints. See the [acceptance matrix](../verification/vehicle-operations-acceptance-matrix.md) for current evidence and open work.

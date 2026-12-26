# Task instruction and independent inspection contract

Status: implementation contract for review. No technical instruction or inspection schedule is approved by this document.

## Existing records

A visit has one controlling work order. Planned tasks and versioned work plans belong to that work order. The controlled-document library stores revisions with draft, review, approved, effective and superseded states. Work-order checklists store a template revision and item definition snapshots. Task work, evidence, qualification and supervisor review records exist. The current closeout projection deliberately marks completion, release and Head inspection unavailable.

## Applicable instruction

A task instruction selection shall bind organisation, site, work-order ID, task ID, work-plan revision ID, controlled-document revision ID, scope basis, selecting actor, signed grant snapshot, selection time and reason. It is a versioned decision. The server must confirm that the selected document revision is effective at the action time, belongs to the same site, applies to the vehicle, task and procedure scope, and has the approved evidence object. A learning article, draft, generic document title or historical unknown cannot satisfy this relation. Changes to the work plan, vehicle scope, document effectivity or task must invalidate the selection until reviewed again.

This relation must not infer applicability from a matching document title or checklist name. Technical management must publish the applicability rule or make a separately authorised, reasoned job-specific selection. The API must show which current task lacks an effective applicable instruction.

## Independent inspection

An inspection requirement shall bind the same work-order/task scope to an approved inspection schedule revision. Store the triggering rule, mandatory checks, qualification and calibration requirements, independence rule, evidence requirements and authorising revision. A decision records inspector, current grant and qualification snapshots, observed results, evidence references, time and reason. Each check has explicit pass, fail, not tested, not applicable or inconclusive outcomes. A fail, missing evidence, unknown or inconclusive mandatory result blocks release. “Not applicable” needs a separately authorised reason when the schedule permits it.

The server must reject a decision by the person who performed safety-critical work when the approved schedule requires an independent inspector. A supervisor or administrator role label alone does not confer inspection or release authority. It must recheck grants, qualifications, schedule effectivity and holds at command time.

## Command and persistence rules

1. Authenticate and lock the site membership, work-order root, current scope, selected document/schedule revision and current signed grant in a stable order.
2. Reject stale work-order or applicable revision versions. Return specific blockers without leaking data from another organisation or site.
3. Persist selection or inspection decision, work-order version, audit event, idempotency receipt and outbox item in the same transaction. Replays with a matching command return the original result after current access checks. A correction appends a new reasoned revision.
4. Supervisor completion requires all current task instructions, qualifications, actual work declarations, required evidence and independent inspection decisions. G4 vehicle release additionally requires all affected holds resolved, applicable tests and qualified release signatory. G5 handover remains separate.
5. When required policy is absent or a revision becomes stale, return a blocked state. A protected stop-work action remains available independently of billing approval.

## Required review decisions

Technical management must approve the task-to-instruction applicability schedule, independent inspection triggers and checklist, required evidence, competency matrix, signatories and internal movement versus final vehicle release sequence. Governance must approve document effectivity and supersession handling. Until these exist, no release command may treat a configured-looking record as authority.

## Acceptance tests

- Draft, approved but not effective, expired, superseded and wrong-site instructions fail applicability.
- Current effective instruction with exact vehicle/task scope and accepted evidence succeeds in a synthetic allowed case. A changed work plan makes the old selection stale.
- A critical-work performer cannot self-inspect when independence is required. A distinct qualified inspector with current grant can decide only the approved checks.
- Not tested, inconclusive, failed, missing evidence, expired qualification, unsafe equipment and open safety hold block completion or release independently.
- Grant revocation concurrent with sign-off leaves at most one serially valid decision. Two submissions with the same command ID create one event and one decision. Stale version produces a conflict.
- G3 completion never implies G4 release. G4 never implies reconciled payment or G5 customer handover.
- Cross-site and cross-organisation reads, API commands, reports and attachments are denied.
- Browser shows a named blocker and next permissible actor at phone, desktop, keyboard and zoom sizes.

This contract does not certify a controlled procedure, inspection schedule or live readiness. Database-backed, browser and staff acceptance evidence remains required.

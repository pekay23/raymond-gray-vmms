import { z } from 'zod';
import { uuid } from './db.js';

// These facts must be loaded and locked by the server. They are never accepted
// from a client as proof of authority.
const revision = z.object({ id: uuid, revision: z.number().int().positive() }).strict();
const instant = z.number().int().nonnegative();
const authority = z.object({
  staffId: uuid, grant: revision, qualification: revision,
  active: z.boolean(), grantCurrent: z.boolean(), qualificationCurrent: z.boolean(),
  scopeCovered: z.boolean(),
}).strict();
const basis = z.object({
  organisationId: uuid, siteId: uuid, workOrderId: uuid, taskId: uuid,
  scope: revision, assignment: revision, instruction: revision, policy: revision,
}).strict();

export const hvPermitEvaluationSchema = z.object({
  now: instant,
  currentBasis: basis,
  policyApproved: z.boolean(),
  instructionEffective: z.boolean(),
  classificationConfirmed: z.boolean(),
  equipmentCurrent: z.boolean(),
  emergencyCoverCurrent: z.boolean(),
  supervisionCurrent: z.boolean(),
  stopHoldOpen: z.boolean(),
  // The approved site policy supplies the duration. There is no default.
  maxValidityMs: z.number().int().positive(),
  permit: z.object({
    id: uuid, basis, state: z.enum(['issued','suspended','closed','revoked']),
    validFrom: instant, validUntil: instant,
    issuer: authority, reviewer: authority, supervisor: authority,
    workers: z.array(authority).min(1),
    evidenceIds: z.array(uuid).min(1),
  }).strict(),
}).strict();

/** Evaluate persisted, current facts immediately before a protected action. */
export function evaluateHvPermit(raw: unknown, actingStaffId: string):
  { allowed: true } | { allowed: false; reason: string } {
  const parsed = hvPermitEvaluationSchema.safeParse(raw);
  if (!parsed.success) return { allowed: false, reason: 'PERMIT_FACTS_INVALID' };
  const f = parsed.data, p = f.permit;
  if (!f.policyApproved || !f.instructionEffective || !f.classificationConfirmed)
    return { allowed: false, reason: 'PERMIT_POLICY_REQUIRED' };
  if (JSON.stringify(f.currentBasis) !== JSON.stringify(p.basis))
    return { allowed: false, reason: 'PERMIT_SCOPE_CHANGED' };
  if (p.state !== 'issued' || p.validUntil <= p.validFrom ||
      p.validUntil - p.validFrom > f.maxValidityMs || f.now < p.validFrom || f.now >= p.validUntil)
    return { allowed: false, reason: 'PERMIT_NOT_CURRENT' };
  if (f.stopHoldOpen || !f.equipmentCurrent || !f.emergencyCoverCurrent || !f.supervisionCurrent)
    return { allowed: false, reason: 'PERMIT_CONDITIONS_CHANGED' };
  if (p.issuer.staffId === p.reviewer.staffId ||
      p.workers.some(w => w.staffId === p.reviewer.staffId))
    return { allowed: false, reason: 'PERMIT_INDEPENDENCE_REQUIRED' };
  const people = [p.issuer, p.reviewer, p.supervisor, ...p.workers];
  if (people.some(x => !x.active || !x.grantCurrent || !x.qualificationCurrent || !x.scopeCovered))
    return { allowed: false, reason: 'PERMIT_AUTHORITY_CHANGED' };
  if (!p.workers.some(x => x.staffId === actingStaffId))
    return { allowed: false, reason: 'PERMIT_WORKER_REQUIRED' };
  return { allowed: true };
}

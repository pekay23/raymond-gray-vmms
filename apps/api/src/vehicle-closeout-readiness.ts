import { z } from 'zod';

/** Server projection input. Each flag must come from current scoped database records, never a client payload. */
export const vehicleCloseoutFactsSchema = z.object({
  effectiveInstruction: z.boolean(),
  taskEvidenceAccepted: z.boolean(),
  performerQualificationCurrent: z.boolean(),
  supervisorGrantCurrent: z.boolean(),
  supervisorSignoffCurrent: z.boolean(),
  requiredIndependentInspection: z.boolean(),
  independentInspectorDistinct: z.boolean(),
  inspectorGrantCurrent: z.boolean(),
  inspectionPassed: z.boolean(),
  inspectionEvidenceAccepted: z.boolean(),
  releaseGrantCurrent: z.boolean(),
  openSafetyHolds: z.number().int().nonnegative(),
  failedTests: z.number().int().nonnegative(),
  unresolvedRisks: z.number().int().nonnegative(),
}).strict();

export function assessVehicleCloseout(raw: unknown) {
  const facts=vehicleCloseoutFactsSchema.parse(raw);
  const blockers: string[]=[];
  if (!facts.effectiveInstruction) blockers.push('effective-instruction-required');
  if (!facts.taskEvidenceAccepted) blockers.push('task-evidence-required');
  if (!facts.performerQualificationCurrent) blockers.push('performer-qualification-required');
  if (!facts.supervisorGrantCurrent) blockers.push('supervisor-grant-required');
  if (!facts.supervisorSignoffCurrent) blockers.push('supervisor-signoff-required');
  if (facts.requiredIndependentInspection) {
    if (!facts.independentInspectorDistinct) blockers.push('independent-inspector-required');
    if (!facts.inspectorGrantCurrent) blockers.push('inspector-grant-required');
    if (!facts.inspectionPassed) blockers.push('inspection-pass-required');
    if (!facts.inspectionEvidenceAccepted) blockers.push('inspection-evidence-required');
  }
  if (!facts.releaseGrantCurrent) blockers.push('release-grant-required');
  if (facts.openSafetyHolds>0) blockers.push('safety-hold-open');
  if (facts.failedTests>0) blockers.push('test-failed');
  if (facts.unresolvedRisks>0) blockers.push('risk-unresolved');
  return {ready:blockers.length===0,blockers};
}

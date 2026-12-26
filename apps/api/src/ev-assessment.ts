import { z } from 'zod';

const reference = z.string().trim().min(1).max(500);
const result = z.enum(['satisfactory','defect','not-tested','not-applicable','inconclusive']);
const componentDisposition=z.object({
  component:reference, damage:reference, disposition:z.enum(['repair','replace','reuse','investigate','non-repairable']),
  justification:reference, oemSource:reference.nullable(), evidenceIds:z.array(z.uuid()).max(20),
  labourMinutes:z.number().int().nonnegative().nullable(), partsReference:reference.nullable(),
  leadTime:reference.nullable(), constraints:reference.nullable(),
}).strict();
const costScenario=z.object({
  name:reference,currency:z.string().regex(/^[A-Z]{3}$/),
  lines:z.array(z.object({category:z.enum(['labour','parts','recovery','diagnostics','subcontracting','calibration','tax','contingency']),
    description:reference,amountMinor:z.number().int().nonnegative().max(100000000000)}).strict()).min(1).max(100),
}).strict();
export const evReportDetailsSchema=z.object({
  assessmentDate:z.iso.date(),location:reference,safetyPrecautions:reference,
  vehicleYear:z.number().int().min(1886).max(2200).nullable().optional(),
  insurer:reference.nullable().optional(),claimReference:reference.nullable().optional(),
  policyReference:reference.nullable().optional(),payer:reference.nullable().optional(),
  incidentType:reference.nullable().optional(),
  recoveryStorageRestrictions:reference,isolationStatus:reference,
  preExistingDamage:reference,priorRepairs:reference,batteryConfiguration:reference,
  instrumentReferences:z.array(z.object({identity:reference,calibrationStatus:reference,source:reference}).strict()).max(50),
  componentDispositions:z.array(componentDisposition).max(200),
  costScenarios:z.array(costScenario).max(20),
  valuation:z.object({currency:z.string().regex(/^[A-Z]{3}$/),preLossMinor:z.number().int().nonnegative().nullable(),
    salvageMinor:z.number().int().nonnegative().nullable(),threshold:reference.nullable(),source:reference,date:z.iso.date()}).strict().nullable(),
}).strict();
export const evAssessmentContentSchema = z.object({
  templateRevisionId: z.uuid(),
  vehicleCategory: z.enum(['BEV','HEV','PHEV','EREV']),
  incidentSummary: reference,
  oemReference: reference.nullable(),
  checks: z.array(z.object({
    code: reference,
    group: z.enum(['initial-safety','battery-hv','powertrain-electronics','mechanical-body','other']),
    result,
    notes: reference,
    evidenceIds: z.array(z.uuid()).max(20),
  }).strict()).min(1).max(200),
  safetyHoldOpen: z.boolean(),
  technicalRecommendation: z.enum(['repairable','further-investigation','non-repairable']).nullable(),
  economicStatus: z.enum(['not-evaluated','potentially-economical','potential-total-loss']),
  limitations: z.array(reference).max(50),
  reportDetails:evReportDetailsSchema.optional(),
}).strict().superRefine((content, ctx) => {
  const codes=content.checks.map(check=>check.code);
  if (new Set(codes).size!==codes.length) ctx.addIssue({code:'custom',path:['checks'],message:'Check codes must be unique.'});
});
export type EvAssessmentContent = z.infer<typeof evAssessmentContentSchema>;

/** An issued report requires explicit human review and no unresolved safety or unknown result. */
export function assessEvReportReadiness(raw: unknown) {
  const content=evAssessmentContentSchema.parse(raw);
  const blockers: string[]=[];
  if (content.safetyHoldOpen) blockers.push('Open safety hold');
  if (content.checks.some(check=>check.result==='not-tested'||check.result==='inconclusive')) {
    blockers.push('Incomplete or inconclusive checks require engineer review');
  }
  if (content.technicalRecommendation===null) blockers.push('Technical recommendation missing');
  if (content.oemReference===null) blockers.push('Manufacturer reference missing');
  if (!content.reportDetails) blockers.push('Assessment report details missing');
  return {ready:blockers.length===0,blockers};
}

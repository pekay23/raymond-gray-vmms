import { z } from 'zod';

const id=z.uuid();
const amount=z.string().regex(/^(0|[1-9][0-9]{0,37})$/);
export const invoiceReadinessInputSchema=z.object({
  workOrderId:id,
  payingPartyId:id.nullable(),
  customerAuthorisationId:id.nullable(),
  financeConfigurationRevisionId:id.nullable(),
  rateVersionIds:z.array(id).max(100),
  sourceLines:z.array(z.object({
    sourceId:id,
    kind:z.enum(['approved-labour','issued-part','authorised-attendance','authorised-diagnostic','approved-external']),
    amountMinor:amount,
    currency:z.string().regex(/^[A-Z]{3}$/),
    approved:z.literal(true),
  }).strict()).max(200),
  taxRuleReference:z.string().trim().min(1).max(500).nullable(),
  numberingRuleReference:z.string().trim().min(1).max(500).nullable(),
  termsReference:z.string().trim().min(1).max(500).nullable(),
  preparerUserId:id,
  checkerUserId:id.nullable(),
  checkerGrantId:id.nullable(),
}).strict();
export type InvoiceReadinessInput=z.input<typeof invoiceReadinessInputSchema>;

/** Decision support only. The issued invoice command must recheck every underlying record and grant. */
export function evaluateInvoiceReadiness(raw:InvoiceReadinessInput) {
  const input=invoiceReadinessInputSchema.parse(raw);
  const blockers:string[]=[];
  if (!input.payingPartyId) blockers.push('Paying client missing');
  if (!input.customerAuthorisationId) blockers.push('Customer authorisation missing');
  if (!input.financeConfigurationRevisionId) blockers.push('Effective Finance configuration missing');
  if (input.rateVersionIds.length===0) blockers.push('Approved rate version missing');
  if (!input.taxRuleReference) blockers.push('Tax rule unresolved');
  if (!input.numberingRuleReference) blockers.push('Invoice numbering unresolved');
  if (!input.termsReference) blockers.push('Payment terms unresolved');
  if (input.sourceLines.length===0) blockers.push('No approved charge sources');
  const sourceIds=input.sourceLines.map(line=>line.sourceId);
  if (new Set(sourceIds).size!==sourceIds.length) blockers.push('Duplicate source line');
  if (new Set(input.sourceLines.map(line=>line.currency)).size>1) blockers.push('Mixed currencies');
  if (!input.checkerUserId || !input.checkerGrantId) blockers.push('Independent checker required');
  if (input.checkerUserId===input.preparerUserId) blockers.push('Preparer cannot check their own invoice');
  return { issuable:blockers.length===0, blockers };
}

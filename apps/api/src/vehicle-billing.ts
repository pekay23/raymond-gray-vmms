import { z } from 'zod';

const id=z.uuid();
const units=z.string().regex(/^(0|[1-9][0-9]{0,37})$/).transform(BigInt);
const allocation=z.object({
 id,paymentId:id,invoiceRevisionId:id,amountMinor:units,currency:z.string().regex(/^[A-Z]{3}$/),
 verified:z.literal(true),reversed:z.literal(false),
}).strict();
export const billingBalanceInputSchema=z.object({
 invoiceRevisionId:id,state:z.enum(['checked','issued','voided','credited']),
 totalMinor:units,currency:z.string().regex(/^[A-Z]{3}$/),
 allocations:z.array(allocation).max(1000),
}).strict();
export type BillingBalanceInput=z.input<typeof billingBalanceInputSchema>;

/** Projection only. Posting must lock and recheck invoice and payment roots in one transaction. */
export function projectInvoiceBalance(raw:BillingBalanceInput) {
 const input=billingBalanceInputSchema.parse(raw);
 if(input.state!=='issued'&&input.allocations.length>0) throw new Error('Only an issued invoice accepts payment allocation.');
 const seen=new Set<string>();
 let paid=0n;
 for(const line of input.allocations){
  if(seen.has(line.id)) throw new Error('Duplicate allocation.');
  seen.add(line.id);
  if(line.invoiceRevisionId!==input.invoiceRevisionId) throw new Error('Allocation targets another invoice.');
  if(line.currency!==input.currency) throw new Error('Allocation currency differs from invoice.');
  if(line.amountMinor===0n) throw new Error('Allocation must be positive.');
  paid+=line.amountMinor;
 }
 if(paid>input.totalMinor) throw new Error('Invoice allocation exceeds its total.');
 return {currency:input.currency,totalMinor:input.totalMinor.toString(),
  verifiedAllocatedMinor:paid.toString(),outstandingMinor:(input.totalMinor-paid).toString(),
  settled:input.state==='issued'&&paid===input.totalMinor};
}

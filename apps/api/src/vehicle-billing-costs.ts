import { z } from 'zod';

const units=z.string().regex(/^(0|[1-9][0-9]{0,37})$/).transform(BigInt);
const line=z.object({
 id:z.uuid(),
 sourceId:z.uuid(),
 category:z.enum(['parts','external-labour','partner-facility','independent-technician','recovery','logistics','other-direct']),
 amountMinor:units,
}).strict();
export const jobContributionInputSchema=z.object({
 currency:z.string().regex(/^[A-Z]{3}$/),
 recognisedRevenueMinor:units,
 directCosts:z.array(line).max(1000),
}).strict();
export type JobContributionInput=z.input<typeof jobContributionInputSchema>;

/** Contribution is a management projection. Employee pot allocations are not a second job cost. */
export function calculateJobContribution(raw:JobContributionInput) {
 const input=jobContributionInputSchema.parse(raw);
 const sources=new Set<string>();
 let cost=0n;
 for(const item of input.directCosts){
  if(sources.has(item.sourceId)) throw new Error('A direct cost source was counted twice.');
  sources.add(item.sourceId);
  cost+=item.amountMinor;
 }
 const contribution=input.recognisedRevenueMinor-cost;
 return {currency:input.currency,revenueMinor:input.recognisedRevenueMinor.toString(),
  directCostMinor:cost.toString(),contributionMinor:contribution.toString(),
  loss:contribution<0n};
}

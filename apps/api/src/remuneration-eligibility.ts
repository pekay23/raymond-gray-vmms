import { z } from 'zod';

const factsSchema = z.object({
  invoiceId: z.uuid(),
  sourceJobId: z.uuid(),
  ownership: z.enum(['rg','partner']),
  classification: z.enum(['servicing','repair','mixed','diagnostics','inspection','recovery','other']),
  authorisedWork: z.boolean(),
  jobCardComplete: z.boolean(),
  technicalClosed: z.boolean(),
  invoiceIssued: z.boolean(),
  verifiedFullyPaid: z.boolean(),
  reversed: z.boolean(),
}).strict();

export type RemunerationFacts = z.input<typeof factsSchema>;
export type ContributionPolicy = {
  servicingMinor: string;
  repairMinor: string;
  mixed: 'excluded' | 'servicing' | 'repair';
};

/** Evaluate a single invoice using server-owned facts. Posting requires job-level deduplication. */
export function evaluateContribution(raw: RemunerationFacts, policy: ContributionPolicy) {
  const facts = factsSchema.parse(raw);
  const rates = z.object({
    servicingMinor:z.string().regex(/^(0|[1-9][0-9]{0,17})$/),
    repairMinor:z.string().regex(/^(0|[1-9][0-9]{0,17})$/),
    mixed:z.enum(['excluded','servicing','repair']),
  }).strict().parse(policy);
  const eligible = facts.ownership === 'rg' && facts.authorisedWork && facts.jobCardComplete &&
    facts.technicalClosed && facts.invoiceIssued && facts.verifiedFullyPaid && !facts.reversed;
  const category = facts.classification === 'mixed' ? rates.mixed : facts.classification;
  const amount = !eligible ? '0' : category === 'servicing' ? rates.servicingMinor :
    category === 'repair' ? rates.repairMinor : '0';
  return {invoiceId:facts.invoiceId, sourceJobId:facts.sourceJobId, contributionMinor:amount};
}

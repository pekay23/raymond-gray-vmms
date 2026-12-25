import { z } from 'zod';

/** Planning calculations only. Payroll eligibility, approval and settlement are separate server decisions. */
const amount = z.string().regex(/^(0|[1-9][0-9]{0,17})$/).transform(BigInt);
const inputSchema = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/),
  contributionMinor: amount,
  technicians: z.array(z.string().uuid()).max(100),
  technicianBaseMinor: amount,
  technicianTopUpCapMinor: amount,
  technicianMaxTotalMinor: amount.optional(),
  managerBaseMinor: amount.optional(),
  managerTopUpCapMinor: amount.optional(),
  managerMaxTotalMinor: amount.optional(),
  managerId: z.string().uuid().optional(),
}).strict().superRefine((value, context) => {
  const managerFields = [value.managerBaseMinor, value.managerTopUpCapMinor, value.managerId];
  if (managerFields.some(field => field !== undefined) && managerFields.some(field => field === undefined)) {
    context.addIssue({ code: 'custom', message: 'Manager fields must be supplied together.' });
  }
  if (value.technicianMaxTotalMinor !== undefined && (value.technicianMaxTotalMinor < value.technicianBaseMinor || value.technicianMaxTotalMinor > value.technicianBaseMinor + value.technicianTopUpCapMinor)) {
    context.addIssue({code:'custom',message:'Technician maximum total must include base and stay within the top-up ceiling.'});
  }
  if (value.managerMaxTotalMinor !== undefined && (value.managerBaseMinor === undefined || value.managerTopUpCapMinor === undefined || value.managerMaxTotalMinor < value.managerBaseMinor || value.managerMaxTotalMinor > value.managerBaseMinor + value.managerTopUpCapMinor)) {
    context.addIssue({code:'custom',message:'Manager maximum total must include base and stay within the top-up ceiling.'});
  }
  if (new Set(value.technicians).size !== value.technicians.length ||
      (value.managerId && value.technicians.includes(value.managerId))) {
    context.addIssue({ code: 'custom', message: 'Each person must appear once.' });
  }
});

export type RemunerationSimulationInput = z.input<typeof inputSchema>;

export function simulateContributionAllocation(raw: RemunerationSimulationInput) {
  const input = inputSchema.parse(raw);
  const count = BigInt(input.technicians.length);
  const equalShare = count === 0n ? 0n : input.contributionMinor / count;
  const technicianCeiling = input.technicianMaxTotalMinor === undefined ? input.technicianTopUpCapMinor : input.technicianMaxTotalMinor - input.technicianBaseMinor;
  const technicianTopUp = equalShare < technicianCeiling ? equalShare : technicianCeiling;
  const technicians = input.technicians.map(personId => ({
    personId,
    baseMinor: input.technicianBaseMinor.toString(),
    topUpMinor: technicianTopUp.toString(),
    totalMinor: (input.technicianBaseMinor + technicianTopUp).toString(),
  }));
  const technicianAllocated = technicianTopUp * count;
  const afterTechnicians = input.contributionMinor - technicianAllocated;
  const managerCeiling = input.managerMaxTotalMinor !== undefined && input.managerBaseMinor !== undefined
    ? input.managerMaxTotalMinor - input.managerBaseMinor : input.managerTopUpCapMinor;
  const managerTopUp = input.managerId && managerCeiling !== undefined
    ? afterTechnicians < managerCeiling ? afterTechnicians : managerCeiling
    : 0n;
  const manager = input.managerId && input.managerBaseMinor !== undefined
    ? { personId: input.managerId, baseMinor: input.managerBaseMinor.toString(),
        topUpMinor: managerTopUp.toString(), totalMinor: (input.managerBaseMinor + managerTopUp).toString() }
    : null;
  return {
    currency: input.currency,
    technicians,
    manager,
    allocatedMinor: (technicianAllocated + managerTopUp).toString(),
    retainedMinor: (input.contributionMinor - technicianAllocated - managerTopUp).toString(),
    undistributedFromEqualSplitMinor: (input.contributionMinor - equalShare * count).toString(),
  };
}

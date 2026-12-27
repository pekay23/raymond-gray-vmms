import { z } from 'zod';

const units = z.string().regex(/^(0|[1-9][0-9]{0,17})$/).transform(BigInt);
const currency = z.string().regex(/^[A-Z]{3}$/);
const instant = z.iso.datetime({ offset: true });

export const serviceRateSchema = z.object({
  versionId: z.string().uuid(),
  service: z.enum(['routine-service', 'repair-callout', 'roadside-callout']),
  currency,
  state: z.enum(['draft', 'approved', 'withdrawn']),
  effectiveFrom: instant,
  effectiveUntil: instant.nullable(),
  attendanceMinor: units,
  includedMinutes: z.number().int().min(0).max(1440),
  hourlyMinor: units,
  diagnosticMinor: units,
}).strict();
export type ServiceRateInput = z.input<typeof serviceRateSchema>;

export const servicePriceInputSchema = z.object({
  rate: serviceRateSchema,
  authorisedAt: instant,
  actualMinutes: z.number().int().min(0).max(10080),
  authorisedAdditionalMinutes: z.number().int().min(0).max(10080),
  diagnosticAuthorised: z.boolean(),
  diagnosticRequested: z.boolean(),
}).strict();
export type ServicePriceInput = z.input<typeof servicePriceInputSchema>;

function requireEffectiveRate(rate: z.output<typeof serviceRateSchema>, authorisedAt: string) {
  const at = Date.parse(authorisedAt);
  if (rate.state !== 'approved' || at < Date.parse(rate.effectiveFrom) ||
      (rate.effectiveUntil !== null && at >= Date.parse(rate.effectiveUntil))) {
    throw new Error('An approved rate effective at authorisation is required.');
  }
}

/** Calculation for an approved visit. The caller must derive consent and the rate from server records. */
export function calculateServicePrice(raw: ServicePriceInput) {
  const input = servicePriceInputSchema.parse(raw);
  const { rate } = input;
  requireEffectiveRate(rate, input.authorisedAt);
  const extra = Math.min(Math.max(0, input.actualMinutes - rate.includedMinutes), input.authorisedAdditionalMinutes);
  const numerator = rate.hourlyMinor * BigInt(extra);
  if (numerator % 60n !== 0n) throw new Error('A billing precision policy is required for this duration.');
  const labour = numerator / 60n;
  const diagnostic = input.diagnosticAuthorised && input.diagnosticRequested ? rate.diagnosticMinor : 0n;
  return {
    versionId: rate.versionId,
    service: rate.service,
    currency: rate.currency,
    authorisedAt: input.authorisedAt,
    attendanceMinor: rate.attendanceMinor.toString(),
    additionalMinutes: extra,
    additionalLabourMinor: labour.toString(),
    diagnosticMinor: diagnostic.toString(),
    totalMinor: (rate.attendanceMinor + labour + diagnostic).toString(),
  };
}

export const partsPriceInputSchema = z.object({
  currency,
  partsCostMinor: units,
  associatedExpensesMinor: units,
  markupBasisPoints: z.number().int().min(0).max(100000),
  /** Finance must approve the rounding rule when the exact price has fractional minor units. */
  rounding: z.enum(['exact', 'half-up', 'down']),
}).strict();
export type PartsPriceInput = z.input<typeof partsPriceInputSchema>;

/** Apply markup to the complete parts and associated-expense cost base. */
export function calculatePartsPrice(raw: PartsPriceInput) {
  const input = partsPriceInputSchema.parse(raw);
  const cost = input.partsCostMinor + input.associatedExpensesMinor;
  const numerator = cost * BigInt(input.markupBasisPoints);
  const divisor = 10000n;
  if (input.rounding === 'exact' && numerator % divisor !== 0n) {
    throw new Error('A billing precision policy is required for this markup.');
  }
  const markup = input.rounding === 'half-up'
    ? (numerator + divisor / 2n) / divisor
    : numerator / divisor;
  return {
    currency: input.currency,
    costBaseMinor: cost.toString(),
    markupMinor: markup.toString(),
    sellingPriceMinor: (cost + markup).toString(),
  };
}

/** Resolve exactly one approved version at the authorisation instant. */
export function resolveServiceRate(
  candidates: ServiceRateInput[],
  service: ServiceRateInput['service'],
  currencyCode: string,
  authorisedAt: string,
): ServiceRateInput {
  const at = Date.parse(instant.parse(authorisedAt));
  const matching = candidates.map(candidate => serviceRateSchema.parse(candidate)).filter(rate =>
    rate.service === service && rate.currency === currencyCode && rate.state === 'approved' &&
    Date.parse(rate.effectiveFrom) <= at && (rate.effectiveUntil === null || at < Date.parse(rate.effectiveUntil)));
  if (matching.length !== 1) throw new Error('Exactly one approved effective rate is required.');
  const rate = matching[0]!;
  return { ...rate, attendanceMinor: rate.attendanceMinor.toString(), hourlyMinor: rate.hourlyMinor.toString(),
    diagnosticMinor: rate.diagnosticMinor.toString() };
}

/** Capture the source values and inputs alongside the result for an immutable billing record. */
export function calculateServicePriceSnapshot(raw: ServicePriceInput) {
  const input = servicePriceInputSchema.parse(raw);
  const rate: ServiceRateInput = { ...input.rate, attendanceMinor: input.rate.attendanceMinor.toString(),
    hourlyMinor: input.rate.hourlyMinor.toString(), diagnosticMinor: input.rate.diagnosticMinor.toString() };
  const snapshotInput = { ...input, rate };
  return { schemaVersion: 1 as const, input: snapshotInput, price: calculateServicePrice(snapshotInput) };
}

/**
 * Prepare a tariff-derived billing source. The caller still has to persist it
 * through the independent billing approval command and attach accepted
 * evidence. No tax, payer, rounding or posting policy is inferred here.
 */
export const tariffBillingSourceInputSchema = z.object({
  proposalId: z.string().uuid(),
  workOrderId: z.string().uuid(),
  sourceRecordId: z.string().uuid(),
  evidenceId: z.string().uuid(),
  payerApprovalEvidenceId: z.string().uuid(),
  snapshot: z.object({
    rate: serviceRateSchema,
    authorisedAt: instant,
    actualMinutes: z.number().int().min(0).max(10080),
    authorisedAdditionalMinutes: z.number().int().min(0).max(10080),
    diagnosticAuthorised: z.boolean(),
    diagnosticRequested: z.boolean(),
  }).strict(),
}).strict();

export function prepareTariffBillingSource(raw: z.input<typeof tariffBillingSourceInputSchema>) {
  const input = tariffBillingSourceInputSchema.parse(raw);
  const snapshot = calculateServicePriceSnapshot({
    ...input.snapshot,
    rate: {
      ...input.snapshot.rate,
      attendanceMinor: input.snapshot.rate.attendanceMinor.toString(),
      hourlyMinor: input.snapshot.rate.hourlyMinor.toString(),
      diagnosticMinor: input.snapshot.rate.diagnosticMinor.toString(),
    },
  });
  if (input.evidenceId.toLowerCase() === input.payerApprovalEvidenceId.toLowerCase()) {
    throw new Error('Customer approval needs its own accepted evidence record.');
  }
  if (!units.safeParse(snapshot.price.totalMinor).success) {
    throw new Error('The derived total exceeds the billing source amount range.');
  }
  return {
    proposalId: input.proposalId,
    workOrderId: input.workOrderId,
    kind: 'authorised-attendance' as const,
    sourceRecordId: input.sourceRecordId,
    currency: snapshot.price.currency,
    amountMinor: snapshot.price.totalMinor,
    evidenceId: input.evidenceId,
    payerApprovalEvidenceId: input.payerApprovalEvidenceId,
    snapshot,
  };
}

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

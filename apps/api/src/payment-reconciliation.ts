import { z } from 'zod';

const money = z.string().regex(/^(0|[1-9][0-9]{0,37})$/).transform(BigInt);
const id = z.uuid();
const currency = z.string().regex(/^[A-Z]{3}$/);
const allocation = z.object({
  id,
  paymentId: id,
  invoiceId: id,
  amountMinor: money,
  reversedById: id.nullable(),
}).strict();
const inputSchema = z.object({
  paymentId: id,
  payerId: id,
  currency,
  verifiedAmountMinor: money,
  reversedAmountMinor: money,
  allocations: z.array(allocation).max(1000),
}).strict();
export type PaymentBalanceInput = z.input<typeof inputSchema>;

/** Deterministic projection from verified, immutable facts. No customer cash is inferred from an invoice or screenshot. */
export function projectPaymentBalance(raw: PaymentBalanceInput) {
  const input = inputSchema.parse(raw);
  if (input.reversedAmountMinor > input.verifiedAmountMinor) throw new Error('Reversals exceed verified funds.');
  const seen = new Set<string>();
  let allocated = 0n;
  for (const line of input.allocations) {
    if (seen.has(line.id)) throw new Error('Duplicate allocation fact.');
    seen.add(line.id);
    if (line.paymentId !== input.paymentId) throw new Error('Allocation belongs to another payment.');
    if (line.amountMinor === 0n) throw new Error('Allocation must be positive.');
    if (line.reversedById === null) allocated += line.amountMinor;
  }
  const available = input.verifiedAmountMinor - input.reversedAmountMinor;
  if (allocated > available) throw new Error('Active allocations exceed verified, unreversed funds.');
  return {
    paymentId: input.paymentId,
    payerId: input.payerId,
    currency: input.currency,
    verifiedMinor: input.verifiedAmountMinor.toString(),
    reversedMinor: input.reversedAmountMinor.toString(),
    allocatedMinor: allocated.toString(),
    unmatchedMinor: (available - allocated).toString(),
  };
}

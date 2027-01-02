import { z } from 'zod';

const defaultPreference = 'mtn-momo';
const choice = z.object({
  preference: z.enum([defaultPreference, 'bank-transfer']).default(defaultPreference)
}).strict();

/**
 * Guidance for choosing an external payment method. Destination types describe
 * which details Finance must approve, never where to send money. A preference
 * neither constrains the method actually received nor verifies a payment.
 */
export function externalPaymentPreference(raw: unknown = {}) {
  const { preference } = choice.parse(raw);
  return {
    defaultPreference,
    preference,
    options: [
      {
        id: 'mtn-momo', label: 'MTN MoMo', methodCategory: 'mobile-money',
        destinations: ['momo-pay-id', 'merchant-sim-number']
      },
      {
        id: 'bank-transfer', label: 'Bank transfer', methodCategory: 'bank-transfer',
        destinations: ['bank-account']
      }
    ],
    instructionStatus: 'requires-approved-destination'
  } as const;
}

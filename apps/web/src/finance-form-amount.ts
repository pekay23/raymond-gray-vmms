import { parseCurrencyAmountToMinorUnits } from './formatting';

export function currencyAmount(data: FormData, key: string, optional = false): string {
  const value = String(data.get(key) ?? '').trim();
  if (optional && !value) return '0';
  const currency = String(data.get('currency') ?? '').trim();
  try {
    return parseCurrencyAmountToMinorUnits(value, currency);
  } catch (error) {
    throw new Error('Enter a valid amount in the selected currency.', { cause: error });
  }
}

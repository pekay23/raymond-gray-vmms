import test from 'node:test';
import assert from 'node:assert/strict';
import { currencyAmount } from './finance-form-amount';

function fields(currency: string, amount: string) {
  const data = new FormData();
  data.set('currency', currency);
  data.set('amount', amount);
  return data;
}

test('finance forms convert entered amounts using the selected currency precision', () => {
  assert.equal(currencyAmount(fields('GHS', '300.25'), 'amount'), '30025');
  assert.equal(currencyAmount(fields('JPY', '300'), 'amount'), '300');
  assert.equal(currencyAmount(fields('KWD', '1.234'), 'amount'), '1234');
  assert.equal(currencyAmount(fields('GHS', ''), 'amount', true), '0');
});

test('finance forms reject invalid or ambiguous amounts before submission', () => {
  assert.throws(() => currencyAmount(fields('GHS', '1.234'), 'amount'));
  assert.throws(() => currencyAmount(fields('GHS', '-1'), 'amount'));
  assert.throws(() => currencyAmount(fields('XXX', '1'), 'amount'));
  assert.throws(() => currencyAmount(fields('GHS', ''), 'amount'));
});

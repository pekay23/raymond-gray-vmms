import assert from 'node:assert/strict';
import { test } from 'node:test';
import { externalPaymentPreference } from '../src/external-payment-preference.js';

test('MTN MoMo is first by default and supports a Pay ID or merchant SIM number', () => {
  const result = externalPaymentPreference();
  assert.equal(result.preference, 'mtn-momo');
  assert.equal(result.preference, result.defaultPreference);
  assert.deepEqual(result.options[0], {
    id: 'mtn-momo', label: 'MTN MoMo', methodCategory: 'mobile-money',
    destinations: ['momo-pay-id', 'merchant-sim-number']
  });
  assert.equal(result.instructionStatus, 'requires-approved-destination');
});

test('bank transfer is an explicit alternative without changing the next payer’s default', () => {
  const result = externalPaymentPreference({ preference: 'bank-transfer' });
  assert.equal(result.preference, 'bank-transfer');
  assert.deepEqual(result.options[1], {
    id: 'bank-transfer', label: 'Bank transfer', methodCategory: 'bank-transfer',
    destinations: ['bank-account']
  });
  assert.equal(result.instructionStatus, 'requires-approved-destination');
  assert.equal(externalPaymentPreference().preference, 'mtn-momo');
});

test('method selection rejects unreviewed destinations, proof, authority and unsupported methods', () => {
  for (const raw of [
    { preference: 'personal-sim' }, { preference: 'cash' }, { preference: null },
    { preference: 'mtn-momo', merchantNumber: 'unapproved' },
    { preference: 'mtn-momo', payId: 'unapproved' },
    { preference: 'bank-transfer', bankAccount: 'unapproved' },
    { verified: true }, { receipt: 'unverified' }, { dispatchAllowed: true }
  ]) assert.throws(() => externalPaymentPreference(raw));
});

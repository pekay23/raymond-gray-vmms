import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { proposeVehicleBillingSource } from '../src/vehicle-billing-commands.js';
import { calculatePartsPrice, calculateServicePrice, calculateServicePriceSnapshot, prepareTariffBillingSource, resolveServiceRate } from '../src/service-pricing.js';

const rate = {
  versionId: '00000000-0000-4000-8000-000000000001',
  service:'repair-callout' as const, currency:'GHS', state:'approved' as const, effectiveFrom:'2026-12-16T00:00:00Z', effectiveUntil:null, attendanceMinor: '40000', includedMinutes: 60, hourlyMinor: '30000', diagnosticMinor: '60000',
};
const base = { rate, authorisedAt:'2026-12-20T00:00:00Z', actualMinutes: 60, authorisedAdditionalMinutes: 0, diagnosticAuthorised: false, diagnosticRequested: false };

test('reference repair and roadside tariffs with included first hour', () => {
  for (const [attendanceMinor, expected] of [
    ['40000', ['40000','70000','100000','160000']],
    ['65000', ['65000','95000','125000','185000']],
  ] as const) {
    const r = { ...rate, attendanceMinor, service: attendanceMinor === '65000' ? 'roadside-callout' as const : 'repair-callout' as const };
    assert.equal(calculateServicePrice({ ...base, rate:r }).service, r.service);
    assert.equal(calculateServicePrice({ ...base, rate:r }).totalMinor, expected[0]);
    assert.equal(calculateServicePrice({ ...base, rate:r, actualMinutes:120, authorisedAdditionalMinutes:60 }).totalMinor, expected[1]);
    assert.equal(calculateServicePrice({ ...base, rate:r, diagnosticAuthorised:true, diagnosticRequested:true }).totalMinor, expected[2]);
    assert.equal(calculateServicePrice({ ...base, rate:r, actualMinutes:120, authorisedAdditionalMinutes:60, diagnosticAuthorised:true, diagnosticRequested:true }).totalMinor, attendanceMinor === '40000' ? '130000' : '155000');
    assert.equal(calculateServicePrice({ ...base, rate:r, actualMinutes:180, authorisedAdditionalMinutes:120, diagnosticAuthorised:true, diagnosticRequested:true }).totalMinor, expected[3]);
  }
});

test('unapproved time and diagnostics do not become billable', () => {
  const result = calculateServicePrice({ ...base, actualMinutes:180, authorisedAdditionalMinutes:30, diagnosticRequested:true });
  assert.equal(result.totalMinor, '55000');
  assert.equal(result.additionalMinutes, 30);
  assert.equal(result.diagnosticMinor, '0');
  assert.throws(() => calculateServicePrice({ ...base, rate:{ ...rate, hourlyMinor:'10001' }, actualMinutes:90, authorisedAdditionalMinutes:30 }));
});

test('reject invalid amounts and durations', () => {
  assert.throws(() => calculateServicePrice({ ...base, rate:{ ...rate, attendanceMinor:'-1' } }));
  assert.throws(() => calculateServicePrice({ ...base, actualMinutes: -1 }));
});

test('draft, expired and future rates cannot price an approved visit', () => {
  assert.throws(() => calculateServicePrice({ ...base, rate: { ...rate, state:'draft' } }));
  assert.throws(() => calculateServicePrice({ ...base, authorisedAt:'2026-12-15T23:00:00Z' }));
  assert.throws(() => calculateServicePrice({ ...base, rate:{ ...rate, effectiveUntil:'2026-12-19T00:00:00Z' } }));
  assert.equal(calculateServicePrice(base).versionId, rate.versionId);
});

test('parts markup includes associated expenses and preserves exact cost', () => {
  assert.deepEqual(calculatePartsPrice({ currency:'GHS', partsCostMinor:'100000', associatedExpensesMinor:'10000', markupBasisPoints:1000, rounding:'exact' }), {
    currency:'GHS', costBaseMinor:'110000', markupMinor:'11000', sellingPriceMinor:'121000',
  });
  assert.throws(() => calculatePartsPrice({ currency:'GHS', partsCostMinor:'1', associatedExpensesMinor:'0', markupBasisPoints:1000, rounding:'exact' }));
});

test('rate resolution rejects missing, conflicting, expired and differently denominated versions', () => {
  const end = '2027-01-01T00:00:00Z';
  const bounded = { ...rate, effectiveUntil: end };
  assert.equal(resolveServiceRate([bounded], rate.service, 'GHS', rate.effectiveFrom).versionId, rate.versionId);
  assert.throws(() => resolveServiceRate([bounded], rate.service, 'GHS', end));
  assert.throws(() => resolveServiceRate([bounded], rate.service, 'USD', base.authorisedAt));
  assert.throws(() => resolveServiceRate([{ ...bounded, state:'draft' }], rate.service, 'GHS', base.authorisedAt));
  assert.throws(() => resolveServiceRate([bounded, { ...bounded, versionId:'00000000-0000-4000-8000-000000000002' }],
    rate.service, 'GHS', base.authorisedAt));
});

test('a price snapshot retains the authorised source values when a later rate changes', () => {
  const snapshot = calculateServicePriceSnapshot({ ...base, actualMinutes:120, authorisedAdditionalMinutes:60 });
  const later = { ...rate, hourlyMinor:'35000' };
  assert.equal(snapshot.price.totalMinor, '70000');
  assert.equal(snapshot.input.rate.hourlyMinor, '30000');
  assert.equal(calculateServicePrice({ ...snapshot.input, rate:later }).totalMinor, '75000');
  assert.deepEqual(JSON.parse(JSON.stringify(snapshot)), snapshot);
});

test('draft Ghana routine tariff example remains a synthetic calculation', () => {
  const routine = { ...rate, service:'routine-service' as const, attendanceMinor:'25000' };
  const result = calculateServicePrice({ ...base, rate:routine, actualMinutes:120,
    authorisedAdditionalMinutes:60, diagnosticRequested:true, diagnosticAuthorised:true });
  assert.equal(result.totalMinor,'115000');
  assert.equal(result.additionalLabourMinor,'30000');
  assert.equal(result.diagnosticMinor,'60000');
});

test('tariff billing source preserves the approved snapshot and exact derived amount',()=>{
 const source=prepareTariffBillingSource({proposalId:randomUUID(),workOrderId:randomUUID(),sourceRecordId:randomUUID(),
  evidenceId:randomUUID(),payerApprovalEvidenceId:randomUUID(),snapshot:{rate,authorisedAt:'2026-12-20T00:00:00Z',
   actualMinutes:90,authorisedAdditionalMinutes:60,diagnosticAuthorised:false,diagnosticRequested:true}});
 assert.equal(source.kind,'authorised-attendance');
 assert.equal(source.amountMinor,'55000');
 assert.equal(source.snapshot.price.versionId,rate.versionId);
 assert.equal(source.snapshot.input.rate.attendanceMinor,rate.attendanceMinor);
});

test('tariff source compares evidence UUIDs by identity and enforces the billing amount range', () => {
  const evidenceId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const source = { proposalId: randomUUID(), workOrderId: randomUUID(), sourceRecordId: randomUUID(),
    evidenceId, payerApprovalEvidenceId: randomUUID(), snapshot: base };
  assert.throws(() => prepareTariffBillingSource({ ...source, payerApprovalEvidenceId: evidenceId.toUpperCase() }), /Customer approval/);
  const snapshot = { ...base, rate: { ...rate, attendanceMinor: '999999999999999999', diagnosticMinor: '1' } };
  assert.equal(prepareTariffBillingSource({ ...source, snapshot }).amountMinor, snapshot.rate.attendanceMinor);
  assert.throws(() => prepareTariffBillingSource({ ...source, snapshot: {
    ...snapshot, diagnosticRequested: true, diagnosticAuthorised: true,
  } }), /amount range/);
});

test('billing proposal rejects case variants of the same evidence before database access', async () => {
  const evidenceId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  await assert.rejects(proposeVehicleBillingSource(null as never, null as never, randomUUID(), {
    proposalId: randomUUID(), workOrderId: randomUUID(), sourceRecordId: randomUUID(),
    kind: 'authorised-attendance', currency: 'GHS', amountMinor: '40000', reason: 'Test proposal',
    evidenceId, payerApprovalEvidenceId: evidenceId.toUpperCase(),
  }), /Customer approval/);
});

test('tariff billing source rejects shared customer and payer evidence',()=>{
 const evidence=randomUUID();
 assert.throws(()=>prepareTariffBillingSource({proposalId:randomUUID(),workOrderId:randomUUID(),sourceRecordId:randomUUID(),
  evidenceId:evidence,payerApprovalEvidenceId:evidence,snapshot:{rate,authorisedAt:'2026-12-20T00:00:00Z',
   actualMinutes:60,authorisedAdditionalMinutes:0,diagnosticAuthorised:false,diagnosticRequested:false}}),/Customer approval/);
});

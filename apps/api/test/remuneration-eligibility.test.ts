import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateContribution } from '../src/remuneration-eligibility.js';

const id = '00000000-0000-4000-8000-000000000001';
const facts = {invoiceId:id,sourceJobId:id,ownership:'rg' as const,classification:'servicing' as const,
  authorisedWork:true,jobCardComplete:true,technicalClosed:true,invoiceIssued:true,verifiedFullyPaid:true,reversed:false};
const policy = {servicingMinor:'15000',repairMinor:'20000',mixed:'servicing' as const};

test('only fully verified RG work earns a contribution', () => {
  assert.equal(evaluateContribution(facts,policy).contributionMinor,'15000');
  for (const field of ['authorisedWork','jobCardComplete','technicalClosed','invoiceIssued','verifiedFullyPaid'] as const) {
    assert.equal(evaluateContribution({...facts,[field]:false},policy).contributionMinor,'0');
  }
  assert.equal(evaluateContribution({...facts,ownership:'partner'},policy).contributionMinor,'0');
  assert.equal(evaluateContribution({...facts,reversed:true},policy).contributionMinor,'0');
});

test('mixed work receives one configured contribution and diagnostics receive none', () => {
  assert.equal(evaluateContribution({...facts,classification:'mixed'},{...policy,mixed:'repair'}).contributionMinor,'20000');
  assert.equal(evaluateContribution({...facts,classification:'diagnostics'},policy).contributionMinor,'0');
});

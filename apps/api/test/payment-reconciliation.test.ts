import assert from 'node:assert/strict';
import test from 'node:test';
import { projectPaymentBalance } from '../src/payment-reconciliation.js';

const paymentId='00000000-0000-4000-8000-000000000001';
const payerId='00000000-0000-4000-8000-000000000002';
const invoiceId='00000000-0000-4000-8000-000000000003';
const line={id:'00000000-0000-4000-8000-000000000004',paymentId,invoiceId,amountMinor:'4000',reversedById:null};
const base={paymentId,payerId,currency:'GHS',verifiedAmountMinor:'10000',reversedAmountMinor:'0',allocations:[line]};

test('partial allocation leaves unmatched verified funds',()=>{
  assert.deepEqual(projectPaymentBalance(base),{
    paymentId,payerId,currency:'GHS',verifiedMinor:'10000',reversedMinor:'0',allocatedMinor:'4000',unmatchedMinor:'6000',
  });
});

test('reversal and duplicate controls keep allocation within funds',()=>{
  assert.equal(projectPaymentBalance({...base,reversedAmountMinor:'6000'}).unmatchedMinor,'0');
  assert.throws(()=>projectPaymentBalance({...base,reversedAmountMinor:'6001'}));
  assert.throws(()=>projectPaymentBalance({...base,allocations:[line,line]}));
  assert.throws(()=>projectPaymentBalance({...base,allocations:[{...line,paymentId:payerId}]}));
  assert.equal(projectPaymentBalance({...base,allocations:[{...line,reversedById:payerId}]}).allocatedMinor,'0');
});

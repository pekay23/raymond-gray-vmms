import assert from 'node:assert/strict';
import test from 'node:test';
import { projectInvoiceBalance, type BillingBalanceInput } from '../src/vehicle-billing.js';
const invoiceRevisionId='00000000-0000-4000-8000-000000000001';
const line={id:'00000000-0000-4000-8000-000000000002',
 paymentId:'00000000-0000-4000-8000-000000000003',invoiceRevisionId,
 amountMinor:'4000',currency:'GHS',verified:true as const,reversed:false as const};
const base:BillingBalanceInput={invoiceRevisionId,state:'issued',totalMinor:'10000',currency:'GHS',allocations:[line]};
test('partial verified payment leaves outstanding debt',()=>{
 assert.deepEqual(projectInvoiceBalance(base),{
  currency:'GHS',totalMinor:'10000',verifiedAllocatedMinor:'4000',outstandingMinor:'6000',settled:false,
 });
});
test('no payment can clear a checked invoice and duplicate allocations fail',()=>{
 assert.throws(()=>projectInvoiceBalance({...base,state:'checked'}));
 assert.throws(()=>projectInvoiceBalance({...base,allocations:[line,line]}));
 assert.throws(()=>projectInvoiceBalance({...base,allocations:[{...line,amountMinor:'10001'}]}));
 assert.equal(projectInvoiceBalance({...base,allocations:[{...line,amountMinor:'10000'}]}).settled,true);
});

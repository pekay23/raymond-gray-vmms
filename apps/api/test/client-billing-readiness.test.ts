import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateInvoiceReadiness, type InvoiceReadinessInput } from '../src/client-billing-readiness.js';
const ids=Array.from({length:8},(_,i)=>`00000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`);
const complete:InvoiceReadinessInput={
 workOrderId:ids[0]!,payingPartyId:ids[1]!,customerAuthorisationId:ids[2]!,
 financeConfigurationRevisionId:ids[3]!,rateVersionIds:[ids[4]!],
 sourceLines:[{sourceId:ids[5]!,kind:'approved-labour',amountMinor:'30000',currency:'GHS',approved:true}],
 taxRuleReference:'Approved tax schedule 1',numberingRuleReference:'Invoice sequence 1',termsReference:'Net 30 approved',
 preparerUserId:ids[6]!,checkerUserId:ids[7]!,checkerGrantId:ids[4]!,
};
test('complete checked record is a candidate for server revalidation',()=>{
 assert.equal(evaluateInvoiceReadiness(complete).issuable,true);
});
test('missing terms, source and independent checker block invoice issue',()=>{
 const result=evaluateInvoiceReadiness({...complete,termsReference:null,sourceLines:[],checkerUserId:ids[6]!});
 assert.equal(result.issuable,false);
 assert.ok(result.blockers.includes('Payment terms unresolved'));
 assert.ok(result.blockers.includes('No approved charge sources'));
 assert.ok(result.blockers.includes('Preparer cannot check their own invoice'));
});
test('duplicate charge sources are blocked',()=>{
 assert.ok(evaluateInvoiceReadiness({...complete,sourceLines:[complete.sourceLines[0]!,complete.sourceLines[0]!]}).blockers.includes('Duplicate source line'));
});

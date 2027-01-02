import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import type {PoolClient} from 'pg';
import {readG5InvoiceBalance} from '../src/vehicle-g5-settlement.js';

const scope={organisationId:randomUUID(),siteId:randomUUID(),actorId:randomUUID()};
const payer=randomUUID(),invoice=randomUUID();
async function review(values:{allocated:string;refunded:string;credited:string;pending_refund:boolean},client=payer){
  const db={async query(sql:string,args:unknown[]){
    assert.match(sql,/AS pending_refund/);
    assert.deepEqual(args,[scope.organisationId,scope.siteId,invoice]);
    return {rows:[values]};
  }} as unknown as PoolClient;
  return readG5InvoiceBalance(db,scope,invoice,{total_minor:'10000000000000001',currency_code:'GHS',payer_party_id:payer},client);
}
test('invoice review uses exact minor units and preserves credits and refunds',async()=>{
  const r=await review({allocated:'10000000000000001',refunded:'100',credited:'100',pending_refund:false});
  assert.equal(r.paidMinor,'9999999999999901');
  assert.equal(r.dueMinor,'9999999999999901');
  assert.equal(r.settled,true);
});
test('pending refund, wrong payer and excess credit never appear settled',async()=>{
  const amounts={allocated:'10000000000000001',refunded:'0',credited:'0',pending_refund:false};
  assert.equal((await review({...amounts,pending_refund:true})).settled,false);
  assert.equal((await review(amounts,randomUUID())).settled,false);
  assert.equal((await review({...amounts,credited:'10000000000000002'})).settled,false);
});

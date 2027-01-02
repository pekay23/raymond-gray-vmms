import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createDisabledHyperdrive} from './staff-ui-reusable-database.mjs';
test('Hyperdrive rejection never retries the provider request',async()=>{
 let calls=0;
 await assert.rejects(createDisabledHyperdrive(async body=>{
  calls++;assert.equal(body.caching.disabled,true);
  assert.equal(body.origin.user,'vmms_staff_ui_proof_worker');
  throw Error('synthetic provider rejection');
 },{user:'vmms_staff_ui_proof_worker',password:'synthetic-only'}));
 assert.equal(calls,1);
});
test('disabled Hyperdrive accepts only a valid returned ID',async()=>{
 assert.equal((await createDisabledHyperdrive(async()=>({id:'a'.repeat(32)}),{})).id,'a'.repeat(32));
 await assert.rejects(createDisabledHyperdrive(async()=>({id:'invalid'}),{}));
});

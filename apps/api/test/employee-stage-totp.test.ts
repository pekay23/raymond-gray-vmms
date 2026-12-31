import {test} from 'node:test';
import assert from 'node:assert/strict';
import {syntheticTotp} from '../src/cloudflare-employee-stage-worker.js';

test('isolated pilot TOTP matches RFC 6238 SHA-1 vector',()=>{
 const now=Date.now;
 try{
  Date.now=()=>59000;
  assert.equal(syntheticTotp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'),'287082');
  assert.throws(()=>syntheticTotp('invalid!'));
 }finally{Date.now=now;}
});

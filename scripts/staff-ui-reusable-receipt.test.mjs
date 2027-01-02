import {test} from 'node:test';
import assert from 'node:assert/strict';
import {verifiedWindowEnd} from './staff-ui-reusable-receipt.mjs';
test('protected owner evidence is required, fresh and bound; UI ends before role expiry',()=>{
 const now=Date.now(),args={operationId:'10000000-0000-4000-8000-000000000001',sha:'a'.repeat(40),hyperdriveId:'b'.repeat(32),minutes:20};
 const receipt={...args,action:'open',verifiedAt:new Date(now-1000).toISOString(),roleValidUntil:new Date(now+60000).toISOString()};
 assert.equal(Date.parse(verifiedWindowEnd(JSON.stringify(receipt),args,now)),now+45000);
 for(const patch of [{action:'close'},{sha:'c'.repeat(40)},{hyperdriveId:'d'.repeat(32)},
  {verifiedAt:new Date(now-121000).toISOString()},{roleValidUntil:new Date(now+21*60000).toISOString()}])
  assert.throws(()=>verifiedWindowEnd(JSON.stringify({...receipt,...patch}),args,now));
 assert.throws(()=>verifiedWindowEnd(undefined,args,now));
});

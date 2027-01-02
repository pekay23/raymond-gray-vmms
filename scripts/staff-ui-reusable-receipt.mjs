// The protected environment variable must be written by an independent owner
// after verifying the exact database receipt and Cloudflare metadata.
import assert from 'node:assert/strict';
export function verifiedWindowEnd(raw,{operationId,sha,hyperdriveId,minutes},now=Date.now()){
 assert.ok(raw,'Independent receipt evidence required');
 const receipt=JSON.parse(raw);
 assert.equal(receipt.action,'open');
 assert.equal(receipt.operationId,operationId);
 assert.match(operationId??'',/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
 assert.match(sha??'',/^[a-f0-9]{40}$/);
 assert.match(hyperdriveId??'',/^[a-f0-9]{32}$/i);
 assert.equal(receipt.sha,sha);assert.equal(receipt.hyperdriveId,hyperdriveId);
 const verified=Date.parse(receipt.verifiedAt),expires=Date.parse(receipt.roleValidUntil);
 assert.ok(Number.isFinite(verified)&&verified<=now&&now-verified<=120000);
 assert.ok(Number.isFinite(expires)&&expires>now+15000&&expires<=verified+20*60000);
 assert.ok(Number.isInteger(minutes)&&minutes>=1&&minutes<=20);
 return new Date(Math.min(now+minutes*60000,expires-15000)).toISOString();
}

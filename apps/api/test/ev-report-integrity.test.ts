import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { ApiError } from '../src/errors.js';
import { verifyStoredEvReport } from '../src/ev-report-document.js';

test('stored EV reports require matching bytes, signature and Ed25519 key fingerprint',()=>{
  const pair=generateKeyPairSync('ed25519');
  const pdf=Buffer.from('synthetic report');
  const publicKey=pair.publicKey.export({type:'spki',format:'pem'}).toString();
  const fingerprint=createHash('sha256').update(pair.publicKey.export({type:'spki',format:'der'})).digest('hex');
  const report={pdf,sha256:createHash('sha256').update(pdf).digest('hex'),
    signature:sign(null,pdf,pair.privateKey),key_id:fingerprint,public_key_pem:publicKey};
  assert.doesNotThrow(()=>verifyStoredEvReport(report));
  const changed=Buffer.from('changed synthetic report');
  const other=generateKeyPairSync('ed25519');
  for(const invalid of [
    {...report,pdf:changed},
    {...report,pdf:changed,sha256:createHash('sha256').update(changed).digest('hex')},
    {...report,signature:Buffer.alloc(64)},
    {...report,key_id:'0'.repeat(64)},
    {...report,public_key_pem:other.publicKey.export({type:'spki',format:'pem'}).toString()},
    {...report,public_key_pem:'invalid'},
  ]) assert.throws(()=>verifyStoredEvReport(invalid),(error:unknown)=>
    error instanceof ApiError && error.code==='REPORT_INTEGRITY_ERROR');
});

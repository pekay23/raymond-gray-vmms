import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { ApiError } from '../src/errors.js';
import { verifyStoredEvReport,verifyTrustedEvReport } from '../src/ev-report-document.js';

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

test('sharing requires an explicit trusted fingerprint as well as a valid signature',()=>{
  const pair=generateKeyPairSync('ed25519'),pdf=Buffer.from('synthetic trusted report');
  const key_id=createHash('sha256').update(pair.publicKey.export({type:'spki',format:'der'})).digest('hex');
  const report={pdf,sha256:createHash('sha256').update(pdf).digest('hex'),signature:sign(null,pdf,pair.privateKey),
    key_id,public_key_pem:pair.publicKey.export({type:'spki',format:'pem'}).toString()};
  const code=(expected:string)=>(error:unknown)=>error instanceof ApiError && error.code===expected;
  for(const config of ['', '*', key_id+',invalid', key_id+','+key_id])
    assert.throws(()=>verifyTrustedEvReport(report,config),code('REPORT_TRUST_UNAVAILABLE'));
  assert.throws(()=>verifyTrustedEvReport(report,'0'.repeat(64)),code('REPORT_SIGNER_UNTRUSTED'));
  assert.doesNotThrow(()=>verifyTrustedEvReport(report,key_id));
  assert.throws(()=>verifyTrustedEvReport({...report,pdf:Buffer.from('tampered')},key_id),code('REPORT_INTEGRITY_ERROR'));
});

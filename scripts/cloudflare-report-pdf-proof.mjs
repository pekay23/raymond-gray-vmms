import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, verify } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root=fileURLToPath(new URL('../',import.meta.url));
const temp=await mkdtemp(join(tmpdir(),'vmms-pdf-proof-'));
const {privateKey,publicKey}=generateKeyPairSync('ed25519');
const server=createServer();
await new Promise((done,reject)=>server.once('error',reject).listen(0,'127.0.0.1',done));
const port=server.address().port;
await new Promise(done=>server.close(done));
let child, exited=false;
try {
  const config=join(temp,'wrangler.json');
  await writeFile(config,JSON.stringify({name:'vmms-local-pdf-proof',
    main:resolve(root,'scripts/fixtures/cloudflare-report-pdf-worker.ts'),
    compatibility_date:'2026-12-23',compatibility_flags:['nodejs_compat','enable_nodejs_http_server_modules'],
    vars:{EV_REPORT_SIGNING_PRIVATE_KEY_PEM:privateKey.export({format:'pem',type:'pkcs8'}).toString()}
  }),{mode:0o600});
  child=spawn(process.execPath,[resolve(root,'node_modules/wrangler/bin/wrangler.js'),'dev','--local',
    '--config',config,'--ip','127.0.0.1','--port',String(port)],{
    cwd:temp,env:{...process.env,WRANGLER_SEND_METRICS:'false',WRANGLER_HIDE_BANNER:'true'},
    stdio:['ignore','pipe','pipe'],detached:process.platform!=='win32'
  });
  // Wrangler prints binding values. Discard its output, including the ephemeral key.
  child.stdout.resume();child.stderr.resume();
  child.once('exit',()=>{exited=true;});
  let ready=false;
  for(let i=0;i<120;i++) {
    if(exited) throw new Error('Local Wrangler exited before readiness.');
    try {const r=await fetch('http://127.0.0.1:'+port+'/ready',{signal:AbortSignal.timeout(1000)});
      if(r.status===404){ready=true;break;}} catch { /* Retry while the local server starts. */ }
    await delay(500);
  }
  assert(ready,'Local Workerd did not start.');
  for(const kind of ['assessment','post-repair','invoice','receipt']) {
    const response=await fetch('http://127.0.0.1:'+port+'/'+kind,{signal:AbortSignal.timeout(30000)});
    assert.equal(response.status,200,kind+' response');
    const pdf=Buffer.from(await response.arrayBuffer());
    assert.equal(pdf.subarray(0,5).toString(),'%PDF-',kind+' header');
    assert(pdf.includes(Buffer.from('/Subtype /Image')),kind+' logo');
    assert(pdf.includes(Buffer.from('https://raymond-gray.org')),kind+' website link');
    assert(pdf.length>1000,kind+' size');
    if(kind==='assessment'||kind==='post-repair') {
      assert.equal(response.headers.get('x-fixture-sha256'),createHash('sha256').update(pdf).digest('hex'));
      const signature=Buffer.from(response.headers.get('x-fixture-signature')??'','base64');
      assert(verify(null,pdf,publicKey,signature),kind+' signature');
      assert(!verify(null,Buffer.concat([pdf,Buffer.from('tamper')]),publicKey,signature),kind+' tamper denial');
    }
    console.log('PASS local Workerd '+kind+' PDF');
  }
} finally {
  if(child&&!exited) {
    try {if(process.platform==='win32') child.kill(); else process.kill(-child.pid,'SIGTERM');} catch { /* The local process may already have exited. */ }
    for(let i=0;i<30&&!exited;i++) await delay(100);
    if(!exited) {try {if(process.platform==='win32') child.kill('SIGKILL'); else process.kill(-child.pid,'SIGKILL');} catch { /* The local process may already have exited. */ }}
  }
  await rm(temp,{recursive:true,force:true});
}

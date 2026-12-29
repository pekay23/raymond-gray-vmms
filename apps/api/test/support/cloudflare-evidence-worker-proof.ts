import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

async function freePort() {
  const server = createServer();
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No local port.');
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return address.port;
}

/** Local-only wrapper. The deployed candidate never exposes the fixture endpoint. */
export async function startEvidenceWorkerProof(connectionString: string) {
  const url = new URL(connectionString);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    || url.username !== 'vmms_cf_evidence_worker' || !url.pathname.startsWith('/vmms_evidence_test_'))
    throw new Error('A disposable loopback evidence test database is required.');
  const directory = await mkdtemp(join(tmpdir(), 'vmms-cf-evidence-proof-'));
  const port = await freePort();
  const source = fileURLToPath(new URL('../../src/cloudflare-evidence-worker.ts', import.meta.url));
  const api = fileURLToPath(new URL('../../', import.meta.url));
  const wrapper = `import worker from ${JSON.stringify(source)};
export default {
  scheduled: worker.scheduled,
  async fetch(request,env) {
    const url=new URL(request.url);
    if(request.method==='POST' && /^\\/fixture\\/quarantine\\/[0-9a-f-]{36}$/.test(url.pathname)) {
      await env.EVIDENCE_BUCKET.put(url.pathname.slice('/fixture/'.length),request.body);
      return new Response('seeded');
    }
    if(request.method==='GET' && /^\\/verify\\/accepted\\/[0-9a-f-]{36}$/.test(url.pathname)) {
      const object=await env.EVIDENCE_BUCKET.get(url.pathname.slice('/verify/'.length));
      return object ? new Response(object.body) : new Response('missing',{status:404});
    }
    return worker.fetch(request,env);
  }
};`;
  const scanner = `export default {async fetch(request) {
    if(request.method!=='POST'||new URL(request.url).pathname!=='/v1/scan')return new Response('invalid',{status:400});
    const bytes=await request.arrayBuffer();
    const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
    const infected=new TextDecoder().decode(bytes).includes('synthetic-infected-marker');
    return Response.json({kind:infected?'infected':'clean',engine:'ClamAV',version:'ClamAV synthetic integration fixture',sha256,detailCode:infected?'signature-found':'clean',scannedAt:new Date().toISOString()});
  }};`;
  await writeFile(join(directory, 'worker.ts'), wrapper);
  await writeFile(join(directory, 'scanner.js'), scanner);
  await writeFile(join(directory, 'worker.json'), JSON.stringify({
    name:'vmms-local-evidence-proof', main:'worker.ts', compatibility_date:'2026-11-10',
    compatibility_flags:['nodejs_compat'], vars:{EVIDENCE_CANDIDATE_ENABLED:'true'},
    hyperdrive:[{binding:'HYPERDRIVE',id:'00000000000000000000000000000000'}],
    r2_buckets:[{binding:'EVIDENCE_BUCKET',bucket_name:'vmms-local-evidence-proof'}],
    services:[{binding:'EVIDENCE_SCANNER',service:'vmms-local-evidence-scanner'}],
  }));
  await writeFile(join(directory, 'scanner.json'), JSON.stringify({
    name:'vmms-local-evidence-scanner',main:'scanner.js',compatibility_date:'2026-11-10',
  }));
  const child = spawn(join(api, 'node_modules/.bin/wrangler'),
    ['dev','--local','--test-scheduled','--ip','127.0.0.1','--port',String(port),
      '--config',join(directory,'worker.json'),'--config',join(directory,'scanner.json')],
    { cwd:api, env:{...process.env,WRANGLER_SEND_METRICS:'false',WRANGLER_HIDE_BANNER:'true',
      CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE:connectionString}, stdio:['ignore','pipe','pipe'] });
  let output = '';
  const collect = (chunk: Buffer) => { output=(output+chunk.toString()).slice(-8000); };
  child.stdout.on('data',collect); child.stderr.on('data',collect);
  let spawnError: Error | undefined;
  child.on('error',error=>{spawnError=error;});
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null && child.pid) {
      const exited = new Promise<void>(resolve=>child.once('exit',()=>resolve()));
      child.kill('SIGTERM');
      await Promise.race([exited,delay(5000)]);
      if(child.exitCode===null && child.signalCode===null) { child.kill('SIGKILL'); await exited; }
    }
    await rm(directory,{recursive:true,force:true});
  };
  const origin = `http://127.0.0.1:${port}`;
  try {
    for(let attempt=0;attempt<180;attempt++) {
      if(spawnError || child.exitCode!==null) throw new Error('Local Worker failed to start: '+(spawnError?.message??output));
      try { if((await fetch(origin,{signal:AbortSignal.timeout(500)})).status===404) return {origin,stop}; }
      catch { /* Wait for the local runtime to listen. */ }
      await delay(500);
    }
    throw new Error('Local Worker startup timed out: '+output);
  } catch(error) { await stop(); throw error; }
}

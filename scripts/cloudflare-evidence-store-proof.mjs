import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';

const require = createRequire(new URL('../apps/web/package.json', import.meta.url));
const { Miniflare } = createRequire(require.resolve('wrangler'))('miniflare');
const ts = createRequire(new URL('../apps/api/package.json', import.meta.url))('typescript');
const source = await readFile(new URL('../apps/api/src/cloudflare-evidence-store.ts', import.meta.url), 'utf8');
const adapter = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText;
const fixture = `
import {CloudflareEvidenceStore} from './store.js';
export default {async fetch(_request,env) {
  const store=new CloudflareEvidenceStore(env.BUCKET);
  const id='10000000-0000-4000-8000-000000000001';
  const quarantine='quarantine/'+id, accepted='accepted/'+id;
  const bytes=new TextEncoder().encode('synthetic evidence bytes');
  const input=()=>({async *[Symbol.asyncIterator](){yield bytes.subarray(0,5);yield bytes.subarray(5);}});
  const read=async stream=>new TextDecoder().decode(await new Response(stream).arrayBuffer());
  const rejects=async action=>{try{await action();return false;}catch{return true;}};
  await store.putQuarantine(quarantine,input(),bytes.length);
  const duplicate=await rejects(()=>store.putQuarantine(quarantine,input(),bytes.length));
  const wrongKey=await rejects(()=>store.readAccepted(quarantine));
  const wrongSize=await rejects(()=>store.putQuarantine('quarantine/10000000-0000-4000-8000-000000000003',input(),bytes.length-1));
  const acceptedDelete=await rejects(()=>store.delete(accepted));
  const wrongTarget=await rejects(()=>store.promoteAccepted(quarantine,'accepted/10000000-0000-4000-8000-000000000002'));
  const before=await read(await store.readQuarantine(quarantine));
  await store.promoteAccepted(quarantine,accepted);
  await store.promoteAccepted(quarantine,accepted);
  const after=await read(await store.readAccepted(accepted));
  await store.delete(quarantine);
  const removed=await rejects(()=>store.readQuarantine(quarantine));
  const acceptedRetained=await read(await store.readAccepted(accepted));
  return Response.json({duplicate,wrongKey,wrongSize,acceptedDelete,wrongTarget,before,after,removed,acceptedRetained});
}};`;
const mf = new Miniflare({ host: '127.0.0.1', port: 0, workers: [{
  config: { name: 'vmms-evidence-store-proof', compatibilityDate: '2026-12-23',
    manifest: { mainModule: 'worker.js', modulesRoot: process.cwd(), modules: {
      'worker.js': { type: 'esm', contents: fixture }, 'store.js': { type: 'esm', contents: adapter },
    } },
    env: { BUCKET: { type: 'r2', name: 'synthetic-private-evidence' } },
  },
}] });
try {
  const origin = await mf.ready;
  const response = await fetch(origin, { signal: AbortSignal.timeout(20000) });
  const body = await response.text();
  assert.equal(response.status, 200, body);
  assert.deepEqual(JSON.parse(body), {
    duplicate: true, wrongKey: true, wrongSize: true, acceptedDelete: true, wrongTarget: true,
    before: 'synthetic evidence bytes', after: 'synthetic evidence bytes',
    removed: true, acceptedRetained: 'synthetic evidence bytes',
  });
  console.log('PASS local Workerd R2 quarantine, overwrite denial, scoped promotion, retry and deletion.');
} finally { await mf.dispose(); }

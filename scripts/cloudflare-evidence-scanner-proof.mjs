import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { ClamAvScanner } from '../apps/api/src/evidence.ts';
import { BoundClamAvScanner } from '../apps/api/src/cloudflare-evidence-scanner.ts';
import { privateClamAvHandler } from '../apps/api/src/private-clamav-handler.ts';
import { createPrivateClamAvServer } from '../apps/api/src/private-clamav-server.ts';
import { startLocalClamAv } from './vmms-local-clamav.mjs';

const stream = bytes => new Response(bytes).body;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const scanner = await startLocalClamAv();
try {
  const handler = privateClamAvHandler(new ClamAvScanner('127.0.0.1', scanner.port, 60_000), 1024);
  const bound = new BoundClamAvScanner({ fetch: handler });
  const clean = Buffer.from('Synthetic clean evidence');
  const infected = Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*');
  const cleanResult = await bound.scan(stream(clean));
  assert.equal(cleanResult.kind, 'clean');
  assert.equal(cleanResult.sha256, digest(clean));
  const infectedResult = await bound.scan(stream(infected));
  assert.equal(infectedResult.kind, 'infected');
  assert.equal(infectedResult.sha256, digest(infected));
  assert.equal((await bound.scan(stream(Buffer.alloc(1025, 65)))).kind, 'unavailable');
  assert.equal((await handler(new Request('https://example.invalid/v1/scan'))).status, 400);
  const invalid = new BoundClamAvScanner({ fetch: async () => Response.json({
    kind: 'clean', engine: 'ClamAV', version: 'ClamAV test', sha256: 'invalid',
    detailCode: 'clean', scannedAt: new Date().toISOString(),
  }) });
  assert.equal((await invalid.scan(stream(clean))).kind, 'unavailable');
  const slow = new BoundClamAvScanner({ fetch: () => new Promise(() => {}) }, 20);
  assert.equal((await slow.scan(stream(clean))).kind, 'unavailable');
  const callerToken = randomBytes(48).toString('base64url');
  const options = { scanner: new ClamAvScanner('127.0.0.1', scanner.port, 60_000),
    callerToken, maxBytes: 1024, maxConcurrent: 2 };
  assert.throws(() => createPrivateClamAvServer({ ...options, callerToken: 'short' }));
  const server = createPrivateClamAvServer(options);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const endpoint = 'http://127.0.0.1:' + address.port + '/v1/scan';
    const headers = { 'content-type': 'application/octet-stream', authorization: 'Bearer ' + callerToken };
    assert.equal((await fetch(endpoint, { method: 'POST', body: clean })).status, 401);
    assert.equal((await fetch(endpoint, { method: 'POST', headers: { ...headers, authorization: 'Bearer invalid' }, body: clean })).status, 401);
    assert.equal((await fetch(endpoint, { method: 'POST', headers, body: Buffer.alloc(1025) })).status, 413);
    const privateClient = new BoundClamAvScanner({ async fetch(request) {
      return fetch(endpoint, { method: 'POST', headers, body: request.body, duplex: 'half' });
    } });
    const cleanVerdict = await privateClient.scan(stream(clean));
    const infectedVerdict = await privateClient.scan(stream(infected));
    assert.equal(cleanVerdict.kind, 'clean');
    assert.equal(cleanVerdict.sha256, digest(clean));
    assert.equal(infectedVerdict.kind, 'infected');
    assert.equal(infectedVerdict.sha256, digest(infected));
    assert.equal((await privateClient.scan(stream(Buffer.alloc(1025, 65)))).kind, 'unavailable');
    console.log('PASS private loopback scanner authentication, bounded streaming and real ClamAV verdicts.');
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  console.log('PASS real ClamAV private handler, clean/infected byte hashes, size limit, malformed verdict and timeout.');
} finally { await scanner.close(); }

// Verify the same client against an actual local Workerd service binding.
const require = createRequire(new URL('../apps/web/package.json', import.meta.url));
const { Miniflare } = createRequire(require.resolve('wrangler'))('miniflare');
const ts = createRequire(new URL('../apps/api/package.json', import.meta.url))('typescript');
const source = await readFile(new URL('../apps/api/src/cloudflare-evidence-scanner.ts', import.meta.url), 'utf8');
const client = ts.transpileModule(source, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022,
} }).outputText;
const storeSource = await readFile(new URL('../apps/api/src/cloudflare-evidence-store.ts', import.meta.url), 'utf8');
const store = ts.transpileModule(storeSource, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022,
} }).outputText;
const worker = `
import {BoundClamAvScanner} from './client.js';
import {CloudflareEvidenceStore} from './store.js';
export default {async fetch(_request,env) {
  const bytes=new TextEncoder().encode('fixture');
  const id='10000000-0000-4000-8000-000000000001';
  const quarantine='quarantine/'+id, accepted='accepted/'+id;
  const store=new CloudflareEvidenceStore(env.BUCKET);
  const input={async *[Symbol.asyncIterator](){yield bytes;}};
  await store.putQuarantine(quarantine,input,bytes.length);
  const verdict=await new BoundClamAvScanner(env.SCANNER).scan(await store.readQuarantine(quarantine));
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
  if(verdict.kind!=='clean'||verdict.sha256!==digest) return new Response('scan rejected',{status:409});
  await store.promoteAccepted(quarantine,accepted);
  const copied=await new Response(await store.readAccepted(accepted)).text();
  return Response.json({verdict,copied});
}};`;
const fixture = `export default {async fetch(request) {
  if(request.method!=='POST'||new URL(request.url).pathname!=='/v1/scan')
    return new Response('bad request',{status:400});
  const bytes=await request.arrayBuffer();
  const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
  return Response.json({kind:'clean',engine:'ClamAV',version:'ClamAV fixture',
    sha256,detailCode:'clean',scannedAt:new Date().toISOString()});
}};`;
const manifest = modules => ({ mainModule: 'worker.js', modulesRoot: process.cwd(),
  modules: Object.fromEntries(Object.entries(modules).map(([name, contents]) => [name, { type: 'esm', contents }])) });
const mf = new Miniflare({ host: '127.0.0.1', port: 0, workers: [
  { config: { name: 'vmms-scanner-client', compatibilityDate: '2026-12-23',
    manifest: manifest({ 'worker.js': worker, 'client.js': client, 'store.js': store }),
    env: { SCANNER: { type: 'worker', worker: 'vmms-scanner-fixture' }, BUCKET: { type: 'r2', name: 'synthetic-scan-proof' } } } },
  { config: { name: 'vmms-scanner-fixture', compatibilityDate: '2026-12-23',
    manifest: manifest({ 'worker.js': fixture }) } },
] });
try {
  const response = await fetch(await mf.ready, { signal: AbortSignal.timeout(20_000) });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.verdict.kind, 'clean');
  assert.equal(result.verdict.sha256, digest(Buffer.from('fixture')));
  assert.equal(result.copied, 'fixture');
  console.log('PASS local Workerd R2 quarantine, private scanner binding, hash check and promotion.');
} finally { await mf.dispose(); }

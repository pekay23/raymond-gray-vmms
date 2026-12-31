import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const require = createRequire(new URL('../apps/web/package.json', import.meta.url));
const { Miniflare } = createRequire(require.resolve('wrangler'))('miniflare');
const ts = createRequire(new URL('../apps/api/package.json', import.meta.url))('typescript');
async function moduleSource(name) {
  const source = await readFile(new URL('../apps/api/src/' + name + '.ts', import.meta.url), 'utf8');
  return ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022,
  } }).outputText;
}
const apiStore = await moduleSource('cloudflare-evidence-api-store');
const r2Store = await moduleSource('cloudflare-evidence-store');
const manifest = modules => ({ mainModule: 'worker.js', modulesRoot: process.cwd(),
  modules: Object.fromEntries(Object.entries(modules).map(([name, contents]) => [name, { type: 'esm', contents }])) });
const client = `
import { Readable } from 'node:stream';
import { BoundEvidenceApiStore } from './api-store.js';
export default { async fetch(_request, env) {
  const api = new BoundEvidenceApiStore(env.STORAGE);
  const id = '10000000-0000-4000-8000-000000000001';
  const quarantine = 'quarantine/' + id, accepted = 'accepted/' + id;
  const bytes = 'synthetic evidence bytes';
  const rejects = async fn => { try { await fn(); return false; } catch { return true; } };
  await api.putQuarantine(quarantine, Readable.from([bytes]), new TextEncoder().encode(bytes).length);
  const duplicate = await rejects(() => api.putQuarantine(quarantine, Readable.from([bytes]), bytes.length));
  const forbiddenRead = await rejects(() => api.readQuarantine(quarantine));
  const forbiddenPromotion = await rejects(() => api.promoteAccepted(quarantine, accepted));
  const forbiddenDelete = await rejects(() => api.delete(accepted));
  await env.SEED.put(accepted, bytes);
  const read = await new Response(await api.readAccepted(accepted)).text();
  await api.delete(quarantine);
  const removed = await env.SEED.get(quarantine) === null;
  return Response.json({duplicate,forbiddenRead,forbiddenPromotion,forbiddenDelete,read,removed});
}}`;
const gateway = `
import { CloudflareEvidenceStore } from './r2-store.js';
import { evidenceApiStorageHandler } from './api-store.js';
export default { fetch(request, env) {
  return evidenceApiStorageHandler(new CloudflareEvidenceStore(env.BUCKET))(request);
}}`;
const mf = new Miniflare({ host: '127.0.0.1', port: 0, workers: [
  { config: { name: 'evidence-api-proof', compatibilityDate: '2026-12-23', compatibilityFlags: ['nodejs_compat'],
    manifest: manifest({ 'worker.js': client, 'api-store.js': apiStore }),
    env: { STORAGE: { type: 'worker', worker: 'evidence-storage-proof' },
      SEED: { type: 'r2', name: 'synthetic-evidence-api-proof' } } } },
  { config: { name: 'evidence-storage-proof', compatibilityDate: '2026-12-23', compatibilityFlags: ['nodejs_compat'],
    manifest: manifest({ 'worker.js': gateway, 'api-store.js': apiStore, 'r2-store.js': r2Store }),
    env: { BUCKET: { type: 'r2', name: 'synthetic-evidence-api-proof' } } } },
] });
try {
  const response = await fetch(await mf.ready, { signal: AbortSignal.timeout(20000) });
  const body = await response.text();
  assert.equal(response.status, 200, body);
  assert.deepEqual(JSON.parse(body), { duplicate: true, forbiddenRead: true, forbiddenPromotion: true,
    forbiddenDelete: true, read: 'synthetic evidence bytes', removed: true });
} finally { await mf.dispose(); }

const bundles = {};
for (const config of ['wrangler.evidence-api-candidate.jsonc', 'wrangler.evidence-storage-candidate.jsonc',
  'wrangler.private-scanner-gateway-review.jsonc']) {
  const path = new URL('../apps/api/' + config, import.meta.url);
  const settings = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(settings.workers_dev, false);
  assert.equal(settings.preview_urls, false);
  for (const forbidden of ['routes','route','triggers','r2_buckets','services','hyperdrive','vars'])
    assert.equal(settings[forbidden], undefined, config + ' must remain unbound');
  const output = await mkdtemp(join(tmpdir(), 'vmms-evidence-review-build-'));
  try {
    const result = spawnSync('./node_modules/.bin/wrangler', ['deploy','--dry-run','--config',config,'--outdir',output],
      { cwd: new URL('../apps/api/', import.meta.url), env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const entry = settings.main.split('/').at(-1).replace(/\.ts$/, '.js');
    bundles[config] = await readFile(join(output, entry), 'utf8');
  } finally { await rm(output, { recursive: true, force: true }); }
}
// Run the actual Wrangler bundles as well as the small adapter fixtures above.
// No database, Auth service or external resource is connected.
const apiBundle = bundles['wrangler.evidence-api-candidate.jsonc'];
const storageBundle = bundles['wrangler.evidence-storage-candidate.jsonc'];
const entryManifest = contents => ({ mainModule: 'worker.js', modulesRoot: process.cwd(),
  modules: { 'worker.js': { type: 'esm', contents } } });
const entries = new Miniflare({ host: '127.0.0.1', port: 0, workers: [
  { config: { name: 'disabled-api', compatibilityDate: '2026-12-23', compatibilityFlags: ['nodejs_compat'],
    manifest: entryManifest(apiBundle) } },
  { config: { name: 'incomplete-api', compatibilityDate: '2026-12-23', compatibilityFlags: ['nodejs_compat'],
    manifest: entryManifest(apiBundle), env: { EVIDENCE_CANDIDATE_ENABLED: { type: 'text', value: 'true' },
      VMMS_EDGE_TOKEN: { type: 'text', value: 'synthetic-edge-token-'.repeat(4) } } } },
  { config: { name: 'disabled-storage', compatibilityDate: '2026-12-23', compatibilityFlags: ['nodejs_compat'],
    manifest: entryManifest(storageBundle) } },
  { config: { name: 'private-storage', compatibilityDate: '2026-12-23', compatibilityFlags: ['nodejs_compat'],
    manifest: entryManifest(storageBundle), env: {
      EVIDENCE_STORAGE_CANDIDATE_ENABLED: { type: 'text', value: 'true' },
      EVIDENCE_BUCKET: { type: 'r2', name: 'synthetic-bundled-evidence' } } } },
] });
try {
  const disabled = await entries.getWorker('disabled-api');
  const url = 'https://vmms-production-api.internal/api/v1/health';
  const off = await disabled.fetch(url);
  assert.equal(off.status, 503);
  assert.equal((await off.json()).error.code, 'EVIDENCE_CANDIDATE_NOT_READY');
  const incomplete = await entries.getWorker('incomplete-api');
  const denied = await incomplete.fetch(url);
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).error.code, 'VERIFIED_INGRESS_REQUIRED');
  const missingPolicy = await incomplete.fetch(url, { headers: {
    'x-vmms-edge-to-api': 'synthetic-edge-token-'.repeat(4), 'x-vmms-verified-client-ip': '192.0.2.10' } });
  assert.equal(missingPolicy.status, 503);
  assert.equal((await missingPolicy.json()).error.code, 'EVIDENCE_CANDIDATE_NOT_READY');
  const key = '10000000-0000-4000-8000-000000000001';
  const storageUrl = 'https://vmms-private-evidence-storage.internal/v1/';
  const disabledStorage = await entries.getWorker('disabled-storage');
  assert.equal((await disabledStorage.fetch(storageUrl + 'quarantine/' + key)).status, 503);
  const storage = await entries.getWorker('private-storage');
  const put = () => storage.fetch(storageUrl + 'quarantine/' + key, { method: 'PUT',
    headers: { 'x-vmms-evidence-length': '9' }, body: 'synthetic' });
  assert.equal((await put()).status, 201);
  assert.equal((await put()).status, 503);
  assert.equal((await storage.fetch(storageUrl + 'quarantine/' + key)).status, 405);
  assert.equal((await storage.fetch(storageUrl + 'accepted/' + key, { method: 'DELETE' })).status, 405);
  assert.equal((await storage.fetch(storageUrl + 'quarantine/' + key, { method: 'DELETE' })).status, 204);
} finally { await entries.dispose(); }
console.log('PASS local Workerd private storage binding, bundled entry-point denial, byte match and unrouted candidate builds.');

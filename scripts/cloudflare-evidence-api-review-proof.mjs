import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { Miniflare } = createRequire(require.resolve('wrangler'))('miniflare');
const output = await mkdtemp(join(tmpdir(), 'vmms-evidence-api-proof-'));
const edge = 'synthetic-edge-only-' + 'a'.repeat(48);
const site = '/api/v1/sites/10000000-0000-4000-8000-000000000001';
let mf;
try {
  const result = spawnSync(fileURLToPath(new URL('../apps/api/node_modules/.bin/wrangler', import.meta.url)), [
    'deploy', '--dry-run', '--config', 'apps/api/wrangler.evidence-api-review.jsonc', '--outdir', output,
  ], { encoding: 'utf8', env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' } });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr || result.stdout);
  const bundle = await readFile(join(output, 'cloudflare-evidence-api-candidate.js'), 'utf8');
  const manifest = contents => ({ mainModule: 'worker.js', modulesRoot: output,
    modules: { 'worker.js': { type: 'esm', contents } } });
  const text = value => ({ type: 'text', value });
  mf = new Miniflare({ host: '127.0.0.1', port: 0, workers: [
    { config: { name: 'evidence-api-review', manifest: manifest(bundle), compatibilityDate: '2026-12-23',
      compatibilityFlags: ['nodejs_compat', 'enable_nodejs_http_server_modules'],
      env: { VMMS_EDGE_TOKEN: text(edge), EVIDENCE_CANDIDATE_ENABLED: text('true'),
        EVIDENCE_ALLOWED_MEDIA_TYPES: text('image/png'), EVIDENCE_BUCKET: { type: 'r2', name: 'synthetic-evidence' },
        EVIDENCE_SCANNER: { type: 'worker', worker: 'synthetic-scanner' } } } },
    { config: { name: 'synthetic-scanner', compatibilityDate: '2026-12-23',
      manifest: manifest("export default {fetch(){return new Response('{}',{status:503});}};") } },
  ] });
  await mf.ready;
  async function check(path, method, headers, status, code) {
    const response = await mf.dispatchFetch('https://vmms-production-api.internal' + path, { method, headers });
    assert.equal(response.status, status, path);
    assert.equal((await response.json()).error.code, code, path);
  }
  const verified = { 'x-vmms-edge-to-api': edge, 'x-vmms-verified-client-ip': '192.0.2.1' };
  await check(site + '/evidence/intents', 'POST', {}, 403, 'VERIFIED_INGRESS_REQUIRED');
  await check(site + '/evidence/intents', 'POST', { ...verified, 'x-vmms-verified-client-ip': 'invalid' }, 403, 'VERIFIED_INGRESS_REQUIRED');
  await check(site + '/other/download', 'GET', verified, 503, 'EVIDENCE_FEATURE_DISABLED');
  await check(site + '/evidence/intents', 'DELETE', verified, 503, 'EVIDENCE_FEATURE_DISABLED');
  // The explicitly allowed route reaches the unchanged identity preflight.
  // No database, live Auth or actual evidence service is connected.
  await check(site + '/evidence/intents', 'POST', verified, 503, 'PRODUCTION_CONFIG_NOT_READY');
  console.log('PASS local Workerd evidence candidate ingress, method scope and identity preflight.');
} finally {
  await mf?.dispose();
  await rm(output, { recursive: true, force: true });
}

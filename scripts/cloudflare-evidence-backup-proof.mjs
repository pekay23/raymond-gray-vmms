import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';

const webRequire = createRequire(new URL('../apps/web/package.json', import.meta.url));
const { Miniflare } = createRequire(webRequire.resolve('wrangler'))('miniflare');
const ts = createRequire(new URL('../apps/api/package.json', import.meta.url))('typescript');
const source = await readFile(new URL('../apps/api/src/cloudflare-evidence-backup.ts', import.meta.url), 'utf8');
const backup = ts.transpileModule(source, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022,
} }).outputText;
const worker = `
import { backupEvidenceObject, restoreEvidenceObject } from './backup.js';
export default { async fetch(_request, env) {
  const check = (ok, message) => { if (!ok) throw Error(message); };
  const rejects = async fn => { try { await fn(); return false; } catch { return true; } };
  const id = '10000000-0000-4000-8000-000000000001';
  const snapshot = '20000000-0000-4000-8000-000000000001';
  const key = 'accepted/' + id;
  const bytes = new TextEncoder().encode('synthetic evidence recovery bytes');
  const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    x => x.toString(16).padStart(2, '0')).join('');
  const object = await env.SOURCE.put(key, bytes);
  const entry = { evidenceId: id, objectType: 'accepted', objectKey: key,
    sizeBytes: bytes.length, sha256, objectVersion: object.version };
  check(await rejects(() => backupEvidenceObject(env.SOURCE, env.SOURCE, snapshot, entry)), 'same bucket');
  check(await rejects(() => backupEvidenceObject(env.SOURCE, env.BACKUP, 'invalid', entry)), 'snapshot');
  check(await rejects(() => backupEvidenceObject(env.SOURCE, env.BACKUP, snapshot,
    { ...entry, objectVersion: 'wrong' })), 'version');
  check(await rejects(() => backupEvidenceObject(env.SOURCE, env.BACKUP, snapshot,
    { ...entry, sha256: '0'.repeat(64) })), 'hash');
  const manifest = await backupEvidenceObject(env.SOURCE, env.BACKUP, snapshot, entry);
  check(await rejects(() => backupEvidenceObject(env.SOURCE, env.BACKUP, snapshot, entry)), 'duplicate backup');
  check(await rejects(() => restoreEvidenceObject(env.BACKUP, env.BACKUP, snapshot, manifest)), 'same restore bucket');
  check(await rejects(() => restoreEvidenceObject(env.BACKUP, env.RESTORE, snapshot,
    { ...manifest, backupKey: '../wrong' })), 'manifest key');
  await restoreEvidenceObject(env.BACKUP, env.RESTORE, snapshot, manifest);
  check(await rejects(() => restoreEvidenceObject(env.BACKUP, env.RESTORE, snapshot, manifest)), 'overwrite');
  const restored = await env.RESTORE.get(key);
  const text = await restored.text();
  check(text === 'synthetic evidence recovery bytes', 'restored bytes');
  await env.BACKUP.put(manifest.backupKey, new TextEncoder().encode('tampered'));
  check(await rejects(() => restoreEvidenceObject(env.BACKUP, env.OTHER, snapshot, manifest)), 'tamper');
  return Response.json({ passed: true });
}};`;
const manifest = { mainModule: 'worker.js', modulesRoot: process.cwd(), modules: {
  'worker.js': { type: 'esm', contents: worker }, 'backup.js': { type: 'esm', contents: backup },
} };
const mf = new Miniflare({ host: '127.0.0.1', port: 0, workers: [{ config: {
  name: 'synthetic-recovery', compatibilityDate: '2026-12-23', compatibilityFlags: ['nodejs_compat'],
  manifest, env: Object.fromEntries(['SOURCE', 'BACKUP', 'RESTORE', 'OTHER'].map(name =>
    [name, { type: 'r2', name: 'synthetic-recovery-' + name.toLowerCase() }])),
} }] });
try {
  const response = await fetch(await mf.ready, { signal: AbortSignal.timeout(20000) });
  const body = await response.text();
  assert.equal(response.status, 200, body);
  assert.deepEqual(JSON.parse(body), { passed: true });
  console.log('PASS local R2 evidence backup/restore, byte hashes, version checks, overwrite and tamper denial.');
} finally { await mf.dispose(); }

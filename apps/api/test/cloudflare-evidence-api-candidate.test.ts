import assert from 'node:assert/strict';
import test from 'node:test';
import { Readable } from 'node:stream';
import { BoundEvidenceApiStore, evidenceApiStorageHandler } from '../src/cloudflare-evidence-api-store.js';
import { parseEvidenceCandidatePolicy } from '../src/cloudflare-evidence-api-policy.js';
import scannerGateway from '../src/cloudflare-private-scanner-gateway.js';
import type { PrivateEvidenceStore } from '../src/evidence.js';
import { createApp } from '../src/routes.js';
import type { Database } from '../src/db.js';
import type { Config } from '../src/config.js';

const id = '00000000-0000-4000-8000-000000000001';
const policyEnv = { EVIDENCE_POLICY_REFERENCE: 'Synthetic review only',
  EVIDENCE_MAX_UPLOAD_BYTES: '1024', EVIDENCE_ALLOWED_MEDIA_TYPES: 'application/pdf' };

test('private scanner gateway fails closed and replaces caller credentials', async () => {
  const token = 'synthetic-token-'.repeat(4);
  let calls = 0;
  const env = { PRIVATE_SCANNER_ENABLED: 'true', PRIVATE_SCANNER_TOKEN: token, PRIVATE_SCANNER_MAX_BYTES: '1024',
    PRIVATE_SCANNER_INGRESS: { async fetch(request: Request) {
      calls++;
      assert.equal(request.url, 'https://private-scanner.invalid/v1/scan');
      assert.equal(request.headers.get('authorization'), 'Bearer ' + token);
      const bytes = await request.text();
      return Response.json({ bytes });
    } } };
  const input = (url = 'https://vmms-private-scanner.internal/v1/scan', body = 'synthetic') =>
    new Request(url, { method: 'POST', headers: { 'content-type': 'application/octet-stream',
      authorization: 'Bearer untrusted' }, body });
  assert.equal((await scannerGateway.fetch(input(), { ...env, PRIVATE_SCANNER_ENABLED: 'false' })).status, 503);
  assert.equal((await scannerGateway.fetch(input(), { ...env, PRIVATE_SCANNER_TOKEN: 'short' })).status, 503);
  assert.equal((await scannerGateway.fetch(input('https://other.invalid/v1/scan'), env)).status, 400);
  assert.equal(calls, 0);
  const result = await scannerGateway.fetch(input(), env);
  assert.deepEqual(await result.json(), { bytes: 'synthetic' });
  assert.equal(calls, 1);
  const oversized = await scannerGateway.fetch(input(undefined, 'x'.repeat(1025)), env);
  assert.equal(oversized.status, 503);
  const oversizedResponse = await scannerGateway.fetch(input(), { ...env,
    PRIVATE_SCANNER_INGRESS: { async fetch() { return Response.json('x'.repeat(4097)); } } });
  assert.equal(oversizedResponse.status, 503);
});

test('evidence candidate requires an explicit bounded policy', () => {
  const policy = parseEvidenceCandidatePolicy(policyEnv);
  assert.equal(policy.maxUploadBytes, 1024);
  assert.deepEqual([...policy.allowedMediaTypes], ['application/pdf']);
  for (const override of [
    { EVIDENCE_POLICY_REFERENCE: '' }, { EVIDENCE_MAX_UPLOAD_BYTES: '0' },
    { EVIDENCE_MAX_UPLOAD_BYTES: '10485761' }, { EVIDENCE_MAX_UPLOAD_BYTES: '1e5' },
    { EVIDENCE_ALLOWED_MEDIA_TYPES: '' }, { EVIDENCE_ALLOWED_MEDIA_TYPES: 'application/pdf,application/pdf' },
    { EVIDENCE_ALLOWED_MEDIA_TYPES: '*/*' },
  ]) assert.throws(() => parseEvidenceCandidatePolicy({ ...policyEnv, ...override }));
});

test('private API storage binding only permits quarantine write/delete and accepted read', async () => {
  const objects = new Map<string, Uint8Array>();
  const store: PrivateEvidenceStore = {
    async putQuarantine(key, stream, size) {
      const bytes = new Uint8Array(await new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>).arrayBuffer());
      if (bytes.length !== size) throw new Error('Size mismatch');
      objects.set(key, bytes);
    },
    async readAccepted(key) {
      const bytes = objects.get(key);
      if (!bytes) throw new Error('Missing');
      return new Response(Uint8Array.from(bytes).buffer).body!;
    },
    async readQuarantine() { throw new Error('Forbidden'); },
    async promoteAccepted() { throw new Error('Forbidden'); },
    async delete(key) { objects.delete(key); },
  };
  const handler = evidenceApiStorageHandler(store);
  const api = new BoundEvidenceApiStore({ fetch: handler });
  await api.putQuarantine('quarantine/' + id, Readable.from(['synthetic']), 9);
  assert.equal(new TextDecoder().decode(objects.get('quarantine/' + id)), 'synthetic');
  objects.set('accepted/' + id, new TextEncoder().encode('accepted'));
  assert.equal(await new Response(await api.readAccepted('accepted/' + id)).text(), 'accepted');
  await assert.rejects(() => api.readQuarantine());
  await assert.rejects(() => api.promoteAccepted());
  await assert.rejects(() => api.delete('accepted/' + id));
  const origin = 'https://vmms-private-evidence-storage.internal/v1/';
  for (const [method, key] of [['GET', 'quarantine/'], ['DELETE', 'accepted/'], ['POST', 'accepted/']] as const) {
    const response = await handler(new Request(origin + key + id, { method }));
    assert.equal(response.status, 405);
  }
  assert.equal((await handler(new Request(origin + 'quarantine/not-an-id'))).status, 404);
  await assert.rejects(() => api.putQuarantine('quarantine/' + id, Readable.from(['x']), 1024 * 1024 * 10 + 1));
  await api.delete('quarantine/' + id);
  assert.equal(objects.has('quarantine/' + id), false);
  assert.equal(objects.has('accepted/' + id), true);
});

test('production evidence injection rejects incomplete or mismatched review policy before database access', async () => {
  const services = { store: {}, scanner: {}, maxUploadBytes: 1024, allowedMediaTypes: new Set(['application/pdf']), async close() {} };
  const pool = { query() { throw new Error('Database must not be reached'); } } as unknown as Database;
  const config = { NODE_ENV: 'production' } as Config;
  const policy = parseEvidenceCandidatePolicy(policyEnv);
  for (const invalid of [undefined, { ...policy, reference: '' }, { ...policy, maxUploadBytes: 2048 },
    { ...policy, allowedMediaTypes: new Set(['image/png']) }]) {
    await assert.rejects(createApp(config, pool, undefined, services as never, undefined, undefined, undefined, invalid),
      /Production evidence services must remain disabled/);
  }
  await assert.rejects(createApp(config, pool, undefined, services as never, undefined, undefined, undefined, policy),
    /Database must not be reached/);
});

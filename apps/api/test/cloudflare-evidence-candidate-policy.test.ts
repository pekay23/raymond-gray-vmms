import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/routes.js';
import type { Config } from '../src/config.js';
import type { Database } from '../src/db.js';
import { candidateEvidence, candidateEvidencePath } from '../src/cloudflare-evidence-candidate-policy.js';

const id = '10000000-0000-4000-8000-000000000001';
const site = `/api/v1/sites/${id}`;
const bucket = {
  async get() { return null; },
  async put() { return null; },
  async delete() {},
};
const scanner = { async fetch() { return new Response('{}', { status: 503 }); } };

test('evidence remains disabled by default even with bindings', () => {
  assert.equal(candidateEvidence({ EVIDENCE_BUCKET: bucket, EVIDENCE_SCANNER: scanner }), null);
  assert.equal(candidateEvidence({ EVIDENCE_CANDIDATE_ENABLED: 'false' }), null);
});

test('candidate requires explicit valid media policy and both private bindings', () => {
  const env = { EVIDENCE_CANDIDATE_ENABLED: 'true', EVIDENCE_ALLOWED_MEDIA_TYPES: 'image/png',
    EVIDENCE_BUCKET: bucket, EVIDENCE_SCANNER: scanner };
  for (const change of [{ EVIDENCE_ALLOWED_MEDIA_TYPES: '' }, { EVIDENCE_ALLOWED_MEDIA_TYPES: 'image/png,image/png' },
    { EVIDENCE_ALLOWED_MEDIA_TYPES: '*/*' }, { EVIDENCE_BUCKET: undefined }, { EVIDENCE_SCANNER: undefined }])
    assert.throws(() => candidateEvidence({ ...env, ...change }));
  const services = candidateEvidence(env);
  assert.ok(services?.store);
  assert.ok(services.scanner);
  assert.deepEqual([...services.allowedMediaTypes], ['image/png']);
  assert.equal(services.maxUploadBytes, 10 * 1024 * 1024);
});

test('only existing evidence routes and methods may pass the candidate ingress', () => {
  for (const [method, path] of [
    ['POST', `${site}/evidence/intents`], ['POST', `${site}/work-orders/${id}/evidence/intents`],
    ['POST', `${site}/work-orders/${id}/evidence`],
    ['POST', `${site}/my-tasks/${id}/${id}/evidence/intents`],
    ['GET', `${site}/evidence/intents/${id}`], ['GET', `${site}/evidence/${id}`],
    ['GET', `${site}/evidence/${id}/download`], ['PUT', `${site}/evidence/intents/${id}/content`],
    ['GET', `${site}/documents/${id}/download`], ['GET', `${site}/my-tasks/${id}/${id}/work-evidence`],
  ]) assert.equal(candidateEvidencePath(method!, path!), true, path);
  for (const [method, path] of [
    ['DELETE', `${site}/evidence/${id}`], ['POST', `${site}/documents/${id}/download`],
    ['GET', `${site}/other/download`], ['POST', '/api/v1/sites/not-a-uuid/evidence/intents'],
    ['GET', `${site}/evidence/${id}/download/extra`],
  ]) assert.equal(candidateEvidencePath(method!, path!), false, path);
});

test('production rejects evidence services without the explicit candidate entry', async () => {
  const services = candidateEvidence({ EVIDENCE_CANDIDATE_ENABLED: 'true',
    EVIDENCE_ALLOWED_MEDIA_TYPES: 'image/png', EVIDENCE_BUCKET: bucket, EVIDENCE_SCANNER: scanner });
  assert.ok(services);
  await assert.rejects(createApp({ NODE_ENV: 'production' } as Config, {} as Database, undefined, services),
    /Production evidence services must remain disabled/);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { createEvidenceServices, createEvidenceIntentInTransaction, uploadEvidence } from '../src/evidence.js';
import { createApp } from '../src/routes.js';
import type { Config } from '../src/config.js';
import type { Database } from '../src/db.js';
import type { PoolClient } from 'pg';
import { Readable } from 'node:stream';

const configured = {
  VMMS_EVIDENCE_S3_ENDPOINT: 'http://127.0.0.1:9000',
  VMMS_EVIDENCE_S3_BUCKET: 'synthetic-test',
  VMMS_EVIDENCE_S3_ACCESS_KEY_ID: 'synthetic-access',
  VMMS_EVIDENCE_S3_SECRET_ACCESS_KEY: 'synthetic-secret',
  VMMS_EVIDENCE_WORKER_S3_ACCESS_KEY_ID: 'synthetic-worker',
  VMMS_EVIDENCE_WORKER_S3_SECRET_ACCESS_KEY: 'synthetic-worker-secret',
  VMMS_EVIDENCE_CLAMAV_HOST: '127.0.0.1',
  VMMS_EVIDENCE_CLAMAV_PORT: '13310',
  VMMS_EVIDENCE_ALLOWED_MIME_TYPES: 'application/pdf',
};
const scope = {
  organisationId: '00000000-0000-4000-8000-000000000001',
  siteId: '00000000-0000-4000-8000-000000000002',
  actorId: '00000000-0000-4000-8000-000000000003',
};
for (const environment of [
  { NODE_ENV: 'production' },
  { VMMS_DEPLOYMENT_STAGE: 'production' },
  { EVIDENCE_MODE: 'disabled' },
]) {
  test(`configured evidence stays disabled for ${JSON.stringify(environment)}`, async () => {
    for (const role of ['api', 'worker'] as const) {
      const services = createEvidenceServices({ ...configured, ...environment }, role);
      assert.equal(services.store, null);
      assert.equal(services.scanner, null);
      assert.equal(services.allowedMediaTypes.size, 0);
      const neverQuery = { query() { throw new Error('Database must not be reached'); } } as unknown as PoolClient;
      await assert.rejects(createEvidenceIntentInTransaction(neverQuery, scope, scope.actorId, {
        purpose: 'attachment', displayName: 'test.pdf', declaredMediaType: 'application/pdf', expectedBytes: 1024,
      }, services), { code: 'EVIDENCE_STORAGE_UNAVAILABLE' });
      await assert.rejects(uploadEvidence({} as Database, scope, scope.actorId, Readable.from(['test']), 4, services),
        { code: 'EVIDENCE_STORAGE_UNAVAILABLE' });
      await services.close();
    }
  });
}

test('production application rejects an injected active evidence service before database access', async () => {
  const services = createEvidenceServices(configured);
  const pool = { query() { throw new Error('Database must not be reached'); } } as unknown as Database;
  try {
    await assert.rejects(createApp({ NODE_ENV: 'production' } as Config, pool, undefined, services),
      /Production evidence services must remain disabled/);
  } finally {
    await services.close();
  }
});

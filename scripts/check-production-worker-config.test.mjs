import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { productionConfigErrors } from './check-production-worker-config.mjs';

const config = JSON.parse(await readFile(new URL('../apps/web/wrangler.production.jsonc', import.meta.url), 'utf8'));

test('production config uses private ingress and disables public alternate URLs', () => {
  assert.deepEqual(productionConfigErrors(config), []);
});

test('missing stage, binding, route handling or URL restrictions block deployment', () => {
  for (const mutate of [
    c => { delete c.vars.VMMS_DEPLOYMENT_STAGE; },
    c => { c.services = []; },
    c => { c.assets.run_worker_first = []; },
    c => { c.workers_dev = true; },
    c => { c.preview_urls = true; },
    c => { c.vars.VMMS_API_ORIGIN = 'https://preview.example'; },
  ]) {
    const changed = structuredClone(config);
    mutate(changed);
    assert.ok(productionConfigErrors(changed).length);
  }
});

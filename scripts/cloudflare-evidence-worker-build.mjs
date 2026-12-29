import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const api = fileURLToPath(new URL('../apps/api/', import.meta.url));
const output = await mkdtemp(join(tmpdir(), 'vmms-evidence-build-'));
try {
  const result = spawnSync(join(api, 'node_modules/.bin/wrangler'),
    ['deploy', '--dry-run', '--config', 'wrangler.evidence-candidate.jsonc', '--outdir', output],
    { cwd: api, env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' }, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = result.status ?? 1;
} finally {
  await rm(output, { recursive: true, force: true });
}

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, rm, access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';
import pg from 'pg';

// Starts its own empty loopback-only cluster. No configured database is used.
const root = resolve(import.meta.dirname, '..');
const binary = name => process.env.VMMS_PG_BIN ? join(process.env.VMMS_PG_BIN, name) : name;
for (const file of ['.env', 'apps/api/.env']) {
  try {
    await access(join(root, file), constants.F_OK);
    throw new Error('Remove local environment files from the disposable checkout before running this proof.');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
const listener = createServer();
await new Promise((resolve, reject) => listener.once('error', reject).listen(0, '127.0.0.1', resolve));
const port = listener.address().port;
await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
const directory = await mkdtemp(join(tmpdir(), 'vmms-pricing-proof-'));
let started = false;
try {
  execFileSync(binary('initdb'), ['-D', directory, '-A', 'trust', '-U', 'fixture_owner'], { stdio: 'ignore' });
  execFileSync(binary('pg_ctl'), ['-D', directory, '-l', join(directory, 'server.log'), '-o', `-h 127.0.0.1 -p ${port}`, '-w', 'start'], { stdio: 'ignore' });
  started = true;
  const database = 'vmms_direct_fixture_' + randomBytes(6).toString('hex');
  const owner = new pg.Client({ host: '127.0.0.1', port, user: 'fixture_owner', database: 'postgres' });
  await owner.connect();
  try { await owner.query('CREATE DATABASE ' + database); } finally { await owner.end(); }
  const password = randomBytes(24).toString('hex');
  const env = {
    PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'test',
    VMMS_FIXTURE_DATABASE: database,
    VMMS_FIXTURE_OWNER_URL: `postgresql://fixture_owner@127.0.0.1:${port}/${database}`,
    VMMS_FIXTURE_RUNTIME_URL: `postgresql://vmms_runtime:${password}@127.0.0.1:${port}/${database}`,
    WRANGLER_SEND_METRICS: 'false',
  };
  const result = spawnSync(process.execPath, ['--import', 'tsx', '--test', 'apps/api/test/vehicle-services-booking-persistence.integration.ts'],
    { cwd: root, env, stdio: 'inherit', timeout: 240000 });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  if (started) execFileSync(binary('pg_ctl'), ['-D', directory, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore' });
  await rm(directory, { recursive: true, force: true });
}

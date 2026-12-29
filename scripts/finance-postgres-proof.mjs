import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import pg from 'pg';

assert.equal(process.env.NODE_ENV, 'test', 'Finance proofs require NODE_ENV=test.');
function localDatabaseUrl(name) {
  const value = process.env[name];
  assert(value, `${name} is required for the disposable proof.`);
  const url = new URL(value);
  assert(['postgres:', 'postgresql:'].includes(url.protocol)
    && ['127.0.0.1', 'localhost'].includes(url.hostname)
    && !url.search && !url.hash, `${name} must be a plain loopback PostgreSQL URL.`);
  return value;
}
const ownerUrl = localDatabaseUrl('MIGRATION_DATABASE_URL');
const runtimeUrl = localDatabaseUrl('DATABASE_URL');
assert.notEqual(new URL(ownerUrl).username, new URL(runtimeUrl).username, 'Use distinct owner and runtime identities.');

const client = new pg.Client({ connectionString: runtimeUrl });
try {
  await client.connect();
  const { rows } = await client.query(`SELECT current_user AS identity, rolsuper, rolcreatedb,
    rolcreaterole, rolinherit, rolbypassrls, rolreplication
    FROM pg_roles WHERE rolname = current_user`);
  const role = rows[0];
  assert(role && role.identity === 'vmms_runtime' && !role.rolsuper && !role.rolcreatedb
    && !role.rolcreaterole && !role.rolinherit && !role.rolbypassrls && !role.rolreplication,
    'The proof requires the restricted vmms_runtime identity.');
} finally {
  await client.end();
}

const result = spawnSync(process.execPath, [
  '--import', 'tsx', '--test', '--test-concurrency=1', '--test-reporter=tap',
  'apps/api/test/vehicle-billing-postgres.test.ts',
  'apps/api/test/vehicle-closeout-postgres.test.ts',
  'apps/api/test/vehicle-payroll-postgres.test.ts',
], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, env: process.env });
if (result.error) throw result.error;
process.stdout.write(result.stdout ?? '');
process.stderr.write(result.stderr ?? '');
assert.equal(result.status, 0, 'PostgreSQL finance proof failed.');
assert.match(result.stdout, /# skipped 0\b/, 'Required PostgreSQL proofs must not be skipped.');
for (const name of [
  'approved source through checked invoice, allocation and receipt',
  'G3 rejects stale version and absent technical policy without a decision',
  'independent payroll review reconciles verified handovers, statements and liabilities',
]) assert(result.stdout.includes(name), `Missing required proof: ${name}`);
console.log('PASS restricted local PostgreSQL billing, closeout and payroll proofs without skips.');

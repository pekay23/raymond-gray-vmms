// Read-only production metadata gate. This script never applies migrations.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import pg from 'pg';
import {checkWorkshopHrMetadata} from '../apps/api/src/workshop-hr-preflight.ts';

assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.match(process.env.GITHUB_SHA??'',/^[0-9a-f]{40}$/);
assert.equal(process.env.VMMS_407_APPROVED_SHA,process.env.GITHUB_SHA);
assert.equal(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),process.env.GITHUB_SHA);
assert.equal(execFileSync('git',['rev-parse','origin/main'],{encoding:'utf8'}).trim(),process.env.GITHUB_SHA);
const stage=process.argv[2];
assert.ok(['before','after'].includes(stage));
assert.equal(process.env.VMMS_MIGRATION_BRANCH_ID,'br-ancient-fire-bjnkcr4r');
let url;
try { url=new URL(process.env.MIGRATION_DATABASE_URL??''); } catch { throw Error('Migration connection is not configured.'); }
if(!/^ep-wispy-butterfly-bj31itym\.(?:[a-z0-9-]+\.)+neon\.tech$/.test(url.hostname))
  throw Error('Unexpected migration endpoint.');
assert.equal(url.pathname,'/raymond_gray_vmms');
const pool=new pg.Pool({connectionString:url.toString(),connectionTimeoutMillis:10000,statement_timeout:10000});
try {
  const c=await pool.connect();
  try {
    const result=await checkWorkshopHrMetadata(c,stage,'vmms_migrator');
    console.log(JSON.stringify(result));
  } finally { c.release(); }
} catch {
  console.error('Workshop/HR metadata gate failed; no writes requested.');
  process.exitCode=1;
} finally { await pool.end(); }

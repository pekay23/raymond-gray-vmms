// Protected staging recovery only. Never disables or deletes a deployed Worker.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {approved,cf,names,ownerUri} from './staff-ui-proof-common.mjs';
import {requireOrphanMetadata,requireOrphanRole} from './staff-ui-proof-recovery-guards.mjs';
const pg=createRequire(new URL('../apps/api/package.json',import.meta.url))('pg');

async function main(){
 approved();
 assert.equal(process.env.CLOUDFLARE_ACCOUNT_ID,'b92155512e8604bae644ef0e55f94749');
 assert.equal(process.env.VMMS_UI_PROOF_AUTH_RETIRED,'true');
 assert.equal(process.env.GITHUB_REF,'refs/heads/codex/staff-ui-bootstrap-recovery-review');
 const confirmedId=process.env.VMMS_UI_PROOF_RECOVERY_HD;
 assert.ok(confirmedId==='none'||/^[a-f0-9]{32}$/i.test(confirmedId??''));
 async function metadata(){
  let workerAbsent=false;
  try{await cf('/workers/scripts/'+names.worker+'/settings');}
  catch(error){if(error.status!==404)throw error;workerAbsent=true;}
  const auth='/workers/scripts/raymond-gray-auth-staging';
  const [authSettings,authSchedules,configs]=await Promise.all([
   cf(auth+'/settings'),cf(auth+'/schedules'),cf('/hyperdrive/configs')]);
  // Read the exact configuration, not a possibly abbreviated list entry.
  if(confirmedId!=='none'&&configs.some(h=>h.name===names.hyperdrive&&h.id===confirmedId)){
   const detail=await cf('/hyperdrive/configs/'+confirmedId);
   assert.equal(detail.id,confirmedId);assert.equal(detail.name,names.hyperdrive);
   configs.splice(configs.findIndex(h=>h.id===confirmedId),1,detail);
  }
  return requireOrphanMetadata({workerAbsent,authSettings,authSchedules,configs,confirmedId});
 }
 await metadata();
 const uri=await ownerUri();
 const pool=new pg.Pool({connectionString:uri.toString(),connectionTimeoutMillis:15000});
 try{
  await requireOrphanRole(pool,process.env.GITHUB_SHA);
  const fixture=spawnSync(resolve('apps/api/node_modules/.bin/tsx'),['scripts/staff-ui-proof-fixture-run.ts','check'],
   {env:{PATH:process.env.PATH,HOME:process.env.HOME,VMMS_STAFF_UI_OWNER_URI:uri.toString(),
    VMMS_UI_PROOF_APPROVED:'isolated-synthetic-only'},stdio:'ignore',timeout:120000});
  assert.equal(fixture.status,0,'Unexpected synthetic fixture state');
  const hd=await metadata();
  if(hd)await cf('/hyperdrive/configs/'+hd,'DELETE');
  const c=await pool.connect();
  try{
   await c.query('BEGIN');
   await requireOrphanRole(c,process.env.GITHUB_SHA);
   const sessions=await c.query('SELECT 1 FROM pg_stat_activity WHERE usename=$1 AND pid<>pg_backend_pid()',[names.role]);
   assert.equal(sessions.rowCount,0,'Restricted role still has connections');
   await c.query(await readFile(new URL('./sql/staff-ui-proof-queue-guard-retire.sql',import.meta.url),'utf8'));
   await c.query(await readFile(new URL('./sql/staff-ui-proof-revoke-grants.sql',import.meta.url),'utf8'));
   await c.query('DROP ROLE '+names.role);
   await c.query('COMMIT');
  }catch(error){await c.query('ROLLBACK');throw error;}finally{c.release();}
  console.log('Exact orphaned bootstrap retired; additive staging migrations and audit retained.');
 }finally{await pool.end();}
}
main().catch(()=>{console.error('Partial recovery stopped. Inspect exact isolated resource metadata before any further action.');process.exitCode=1;});

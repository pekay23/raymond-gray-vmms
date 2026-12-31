import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {approved,cf,names,ownerUri,getHyperdrive} from './staff-ui-proof-common.mjs';
const pg=createRequire(new URL('../apps/api/package.json',import.meta.url))('pg');
async function main(){
 approved();assert.equal(process.env.VMMS_UI_PROOF_AUTH_RETIRED,'true');
 const hd=await getHyperdrive(),settings=await cf('/workers/scripts/'+names.worker+'/settings');
 assert.ok(settings.bindings?.some(b=>b.name==='STAFF_UI_PROOF_ENABLED'&&b.text==='false'),'Disable the UI before retirement');
 const uri=await ownerUri();
 const seed=spawnSync(resolve('apps/api/node_modules/.bin/tsx'),['scripts/staff-ui-proof-fixture-run.ts','retire'],
  {env:{PATH:process.env.PATH,HOME:process.env.HOME,VMMS_STAFF_UI_OWNER_URI:uri.toString(),VMMS_UI_PROOF_APPROVED:'isolated-synthetic-only'},
   stdio:'ignore',timeout:120000});
 assert.equal(seed.status,0,'Synthetic fixture retirement failed');
 // Remove only the new, previously disabled Worker and its dedicated Hyperdrive.
 await cf('/workers/scripts/'+names.worker,'DELETE');
 await cf('/hyperdrive/configs/'+hd.id,'DELETE');
 const pool=new pg.Pool({connectionString:uri.toString(),connectionTimeoutMillis:15000});
 const c=await pool.connect();
 try{
  await c.query('BEGIN');
  await c.query(await readFile(new URL('./sql/staff-ui-proof-queue-guard-retire.sql',import.meta.url),'utf8'));
  await c.query(await readFile(new URL('./sql/staff-ui-proof-revoke-grants.sql',import.meta.url),'utf8'));
  await c.query('DROP ROLE '+names.role);
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();await pool.end();}
 console.log('Isolated UI Worker, Hyperdrive and database role retired; synthetic audit retained.');
}
main().catch(()=>{console.error('Retirement stopped. Inspect exact isolated resource metadata before retry.');process.exitCode=1;});

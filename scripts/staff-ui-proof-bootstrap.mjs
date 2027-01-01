// Manual staging bootstrap only. No secret values are written to output.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {writeFile,readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
import {checkEmployeeHyperdrive,config,ownerUri} from './staff-ui-proof-common.mjs';
const pg=createRequire(new URL('../apps/api/package.json',import.meta.url))('pg');
const database='raymond_gray_vmms_employee_stage',owner='vmms_staging_owner',role='vmms_staff_ui_proof_worker';
const worker='raymond-gray-vmms-ui-proof-stage',hyperdrive=worker;
const account=process.env.CLOUDFLARE_ACCOUNT_ID,cfToken=process.env.CLOUDFLARE_API_TOKEN;
assert.ok(account&&cfToken);
assert.equal(process.env.VMMS_UI_PROOF_APPROVED,'isolated-synthetic-only');
assert.equal(process.env.VMMS_UI_PROOF_CONFIRM_SHA,process.env.GITHUB_SHA);
const cfBase='https://api.cloudflare.com/client/v4/accounts/'+account;
let phase='worker-preflight';
async function cf(path,method='GET',body){
 const response=await fetch(cfBase+path,{method,headers:{authorization:'Bearer '+cfToken,
  ...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
 if(!response.ok)throw Object.assign(Error('Cloudflare operation failed'),{status:response.status});
 const result=await response.json();if(result.success!==true)throw Error('Cloudflare operation rejected');
 return result.result;
}
async function main(){
 // Never overwrite an existing resource with this name.
 let exists=false;
 try{await cf('/workers/scripts/'+worker+'/settings');exists=true;}catch(e){if(e.status!==404)throw e;}
 assert.equal(exists,false,'Worker already exists');
 phase='hyperdrive-preflight';
 const configs=await cf('/hyperdrive/configs');
 assert.ok(Array.isArray(configs)&&!configs.some(x=>x.name===hyperdrive),'Hyperdrive already exists');
 await checkEmployeeHyperdrive();
 phase='neon-connection';
 const uri=await ownerUri();
 phase='database-preflight';
 const pool=new pg.Pool({connectionString:uri.toString(),connectionTimeoutMillis:15000});
 try{
  const pre=(await pool.query(`SELECT current_database()=$1 AS db,current_user=$2 AS owner,
   NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=$3) AS no_role,
   (SELECT max(name) FROM public.schema_migrations) AS ledger`,[database,owner,role])).rows[0];
  assert.ok(pre.db&&pre.owner&&pre.no_role&&['402_scoped_staff_realm_revocation.sql','404_staff_role_access_reauthentication.sql'].includes(pre.ledger),'Unexpected staging state');
  phase='synthetic-migration';
  const migration=spawnSync(resolve('apps/api/node_modules/.bin/tsx'),['scripts/catchment-stage-migrate.mjs'],{
   env:{PATH:process.env.PATH,HOME:process.env.HOME,VMMS_CATCHMENT_STAGE_MIGRATION:'approved-synthetic-only',
    VMMS_UI_STAGE_OWNER_URI:uri.toString(),...(pre.ledger==='404_staff_role_access_reauthentication.sql'
     ?{VMMS_CATCHMENT_STAGE_RESUME:'verified-404'}:{})},stdio:'ignore',timeout:180000});
  if(migration.status!==0)throw Error('Synthetic migration failed');
  phase='retired-fixture-preflight';
  const fixture=spawnSync(resolve('apps/api/node_modules/.bin/tsx'),['scripts/staff-ui-proof-fixture-run.ts','check'],{
   env:{PATH:process.env.PATH,HOME:process.env.HOME,VMMS_STAFF_UI_OWNER_URI:uri.toString(),
    VMMS_UI_PROOF_APPROVED:'isolated-synthetic-only'},stdio:'ignore',timeout:120000});
  if(fixture.status!==0)throw Error('Isolated synthetic fixture is not ready');
  phase='restricted-role';
  const password=randomBytes(48).toString('base64url');
  const c=await pool.connect();
  try{
   await c.query('BEGIN');
   await c.query('CREATE ROLE '+role+' LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS PASSWORD '+pg.escapeLiteral(password));
   assert.match(process.env.GITHUB_SHA||'',/^[a-f0-9]{40}$/);
   await c.query('COMMENT ON ROLE '+role+' IS '+pg.escapeLiteral('vmms-ui-proof-bootstrap:'+process.env.GITHUB_SHA));
   phase='restricted-grants';
   await c.query(await readFile(new URL('./sql/staff-ui-proof-restricted-grants.sql',import.meta.url),'utf8'));
   phase='queue-guard';
   await c.query(await readFile(new URL('./sql/staff-ui-proof-queue-guard.sql',import.meta.url),'utf8'));
   phase='role-verification';
   const check=(await c.query(`SELECT NOT has_column_privilege($1,'public.staff_users','password_hash','SELECT') AS no_password,
    NOT has_table_privilege($1,'public.schema_migrations','INSERT,UPDATE,DELETE') AS readonly_ledger,
    NOT has_schema_privilege($1,'public','CREATE') AS no_create`,[role])).rows[0];
   assert.ok(Object.values(check).every(v=>v===true));
   await c.query('COMMIT');
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
  phase='hyperdrive-create';
  const hd=await cf('/hyperdrive/configs','POST',{name:hyperdrive,
   origin:{scheme:'postgresql',host:uri.hostname,port:Number(uri.port||5432),database,user:role,password},
   caching:{disabled:true}});
  assert.match(hd.id,/^[a-f0-9]{32}$/i);
  await writeFile(process.env.VMMS_UI_PROOF_CONFIG_FILE,JSON.stringify(config(hd)),{mode:0o600});
  console.log('Isolated role, migrations and cache-disabled Hyperdrive prepared. Worker remains disabled.');
 }finally{await pool.end();}
}
main().catch(error=>{console.error('Isolated staging bootstrap failed at '+phase+
 (Number.isInteger(error?.status)?' (HTTP '+error.status+')':/^[0-9A-Z]{5}$/.test(error?.code??'')?' (SQLSTATE '+error.code+')':'')+'. Inspect resource metadata before retry.');process.exitCode=1;});

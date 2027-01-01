// Manual staging bootstrap only. No secret values are written to output.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
import {checkEmployeeHyperdrive,config} from './staff-ui-proof-common.mjs';
const pg=createRequire(new URL('../apps/api/package.json',import.meta.url))('pg');
const project='solitary-wind-26014964',branch='br-twilight-king-bjoj02wg';
const database='raymond_gray_vmms_employee_stage',owner='vmms_staging_owner',role='vmms_staff_ui_proof_worker';
const worker='raymond-gray-vmms-ui-proof-stage',hyperdrive=worker;
const account=process.env.CLOUDFLARE_ACCOUNT_ID,cfToken=process.env.CLOUDFLARE_API_TOKEN,neonToken=process.env.NEON_API_KEY;
assert.ok(account&&cfToken&&neonToken);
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
async function ownerUri(){
 const url=new URL('https://console.neon.tech/api/v2/projects/'+project+'/connection_uri');
 for(const [k,v] of Object.entries({branch_id:branch,database_name:database,role_name:owner,pooled:'false'}))url.searchParams.set(k,v);
 const r=await fetch(url,{headers:{authorization:'Bearer '+neonToken}});
 if(!r.ok)throw Object.assign(Error('Isolated Neon connection unavailable'),{status:r.status});
 const u=new URL((await r.json()).uri);
 assert.equal(decodeURIComponent(u.username),owner);assert.equal(u.pathname,'/'+database);
 assert.ok(/^ep-ancient-snow-bjasmex7[.]/.test(u.hostname));return u;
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
 const dir=await mkdtemp(join(tmpdir(),'vmms-ui-proof-'));
 try{
  const pre=(await pool.query(`SELECT current_database()=$1 AS db,current_user=$2 AS owner,
   NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=$3) AS no_role,
   (SELECT max(name) FROM public.schema_migrations) AS ledger`,[database,owner,role])).rows[0];
  assert.ok(pre.db&&pre.owner&&pre.no_role&&pre.ledger==='402_scoped_staff_realm_revocation.sql','Unexpected staging state');
  phase='synthetic-migration';
  const urlFile=join(dir,'owner-uri');await writeFile(urlFile,uri.toString(),{mode:0o600});
  const migration=spawnSync(resolve('apps/api/node_modules/.bin/tsx'),['scripts/catchment-stage-migrate.mjs'],{
   env:{PATH:process.env.PATH,HOME:process.env.HOME,VMMS_CATCHMENT_STAGE_MIGRATION:'approved-synthetic-only',
    VMMS_EMPLOYEE_STAGE_OWNER_URL_FILE:urlFile},stdio:'ignore',timeout:180000});
  if(migration.status!==0)throw Error('Synthetic migration failed');
  phase='restricted-role';
  const password=randomBytes(48).toString('base64url');
  const c=await pool.connect();
  try{
   await c.query('BEGIN');
   await c.query('CREATE ROLE '+role+' LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS PASSWORD '+pg.escapeLiteral(password));
   await c.query(await readFile(new URL('./sql/staff-ui-proof-restricted-grants.sql',import.meta.url),'utf8'));
   await c.query(await readFile(new URL('./sql/staff-ui-proof-queue-guard.sql',import.meta.url),'utf8'));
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
 }finally{await pool.end();await rm(dir,{recursive:true,force:true});}
}
main().catch(error=>{console.error('Isolated staging bootstrap failed at '+phase+
 (Number.isInteger(error?.status)?' (HTTP '+error.status+')':'')+'. Inspect resource metadata before retry.');process.exitCode=1;});

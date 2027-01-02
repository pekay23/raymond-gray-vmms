// Protected, disabled-only bootstrap. Never run as part of normal CI.
// A single explicitly approved bounded LOGIN validates the provider origin.
// Always close and check for sessions; never retry a rejected provider request.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
import {writeFile} from 'node:fs/promises';
import {approved,cf,names,ownerUri,checkEmployeeHyperdrive,config} from './staff-ui-proof-common.mjs';
import {prepareDisabledDatabase,validateBootstrapOrigin} from './staff-ui-reusable-database.mjs';
const pg=createRequire(new URL('../apps/api/package.json',import.meta.url))('pg');
let phase='approval';
async function main(){
 approved();
 assert.equal(process.env.GITHUB_REF,'refs/heads/codex/reusable-employee-stage');
 assert.equal(process.env.VMMS_REUSABLE_DISABLED_ONLY,'yes');
 assert.equal(process.env.VMMS_REUSABLE_TEMP_LOGIN_APPROVED,'yes');
 assert.match(process.env.GITHUB_SHA??'',/^[a-f0-9]{40}$/);
 phase='cloud-preflight';
 let absent=false;
 try{await cf('/workers/scripts/'+names.worker+'/settings');}
 catch(e){if(e.status!==404)throw e;absent=true;}
 assert.ok(absent);
 const configs=await cf('/hyperdrive/configs');
 assert.ok(Array.isArray(configs)&&!configs.some(x=>x.name===names.hyperdrive));
 await checkEmployeeHyperdrive();
 phase='owner-preflight';
 const uri=await ownerUri();
 const pool=new pg.Pool({connectionString:uri.toString(),connectionTimeoutMillis:15000});
 try{
  const password=randomBytes(48).toString('base64url');
  phase='disabled-owner-transaction';
  await prepareDisabledDatabase(pool,pg,password);
  phase='hyperdrive-create';
  // Origin validation needs the explicitly approved bounded login. Never retry.
  const hd=await validateBootstrapOrigin(pool,(body,signal)=>cf('/hyperdrive/configs','POST',body,signal),
   {scheme:'postgresql',host:uri.hostname,port:Number(uri.port||5432),database:names.database,user:names.role,password});
  phase='disabled-config';
  const cfg={...config(hd,false),workers_dev:false,preview_urls:false,triggers:{crons:[]}};
  await writeFile(process.env.VMMS_UI_PROOF_CONFIG_FILE,JSON.stringify(cfg),{mode:0o600});
  console.log('Disabled baseline prepared. Independently verify Worker and Hyperdrive before any activation.');
 }finally{await pool.end();}
}
main().catch(()=>{console.error('Disabled bootstrap stopped at '+phase+'. Inspect exact resources and use guarded recovery; no automatic retry.');process.exitCode=1;});

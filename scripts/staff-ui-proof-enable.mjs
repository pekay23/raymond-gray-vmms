import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {approved,cf,names,ownerUri,getHyperdrive,checkEmployeeHyperdrive,employeeWorkerHyperdrive,config} from './staff-ui-proof-common.mjs';
async function main(){
 approved();assert.equal(process.env.VMMS_UI_PROOF_AUTH_READY,'true');
 const hd=await getHyperdrive(),settings=await cf('/workers/scripts/'+names.worker+'/settings');
 const bindings=settings.bindings??[];
 const requireBinding=(name,type)=>assert.ok(bindings.some(b=>b.name===name&&b.type===type),'Missing protected binding '+name);
 for(const n of ['SESSION_SECRET','OIDC_CLIENT_SECRET','REALM_CLIENT_SECRET','AUTH_STAGING_ACCESS_TOKEN','VMMS_EMPLOYEE_STAGE_CLIENT_SECRET'])requireBinding(n,'secret_text');
 await checkEmployeeHyperdrive();
 requireBinding('EMPLOYEE_WORKER_DB','hyperdrive');
 assert.ok(bindings.some(b=>b.name==='EMPLOYEE_WORKER_DB'&&b.id===employeeWorkerHyperdrive));
 requireBinding('EMPLOYEE_STAGE_DB','hyperdrive');requireBinding('AUTH_STAGE','service');requireBinding('ASSETS','assets');
 assert.ok(bindings.some(b=>b.name==='EMPLOYEE_STAGE_DB'&&b.id===hd.id));
 assert.ok(bindings.some(b=>b.name==='AUTH_STAGE'&&b.service==='raymond-gray-auth-staging'));
 assert.ok(bindings.some(b=>b.name==='STAFF_UI_PROOF_ENABLED'&&b.text==='false'));
 const uri=await ownerUri();
 const result=spawnSync(resolve('apps/api/node_modules/.bin/tsx'),['scripts/staff-ui-proof-fixture-run.ts','seed'],
  {env:{PATH:process.env.PATH,HOME:process.env.HOME,VMMS_STAFF_UI_OWNER_URI:uri.toString(),
   VMMS_UI_PROOF_APPROVED:'isolated-synthetic-only'},stdio:'ignore',timeout:120000});
 if(result.status!==0)throw Error('Synthetic fixture failed');
 await writeFile(process.env.VMMS_UI_PROOF_CONFIG_FILE,JSON.stringify(config(hd,true)),{mode:0o600});
 console.log('Synthetic fixture prepared and bounded staging configuration written.');
}
main().catch(()=>{console.error('Staging enable failed closed. Inspect isolated fixture and binding state before retry.');process.exitCode=1;});

// Protected branch-only UI gate preparation. No database URI or role changes.
import assert from 'node:assert/strict';
import {verifiedWindowEnd} from './staff-ui-reusable-receipt.mjs';
import {writeFile} from 'node:fs/promises';
import {approved,cf,names,getHyperdrive,checkEmployeeHyperdrive,employeeWorkerHyperdrive,config} from './staff-ui-proof-common.mjs';
async function main(){
 approved();
 assert.equal(process.env.GITHUB_REF,'refs/heads/codex/reusable-employee-stage');
 const action=process.env.VMMS_REUSABLE_ACTION;
 assert.ok(action==='enable'||action==='disable');
 const hd=await getHyperdrive();
 assert.equal(hd.id,process.env.VMMS_REUSABLE_HD_ID);
 await checkEmployeeHyperdrive();
 const settings=await cf('/workers/scripts/'+names.worker+'/settings');
 const bindings=settings.bindings??[];
 assert.ok(bindings.some(b=>b.name==='EMPLOYEE_STAGE_DB'&&b.type==='hyperdrive'&&b.id===hd.id));
 assert.ok(bindings.some(b=>b.name==='EMPLOYEE_WORKER_DB'&&b.type==='hyperdrive'&&b.id===employeeWorkerHyperdrive));
 assert.ok(bindings.some(b=>b.name==='AUTH_STAGE'&&b.type==='service'&&b.service==='raymond-gray-auth-staging'));
 if(action==='enable'){
  assert.equal(process.env.VMMS_REUSABLE_AUTH_READY,'true');
  assert.match(process.env.VMMS_REUSABLE_OPEN_RECEIPT??'',/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  const minutes=Number(process.env.VMMS_REUSABLE_MINUTES);
  assert.ok(Number.isInteger(minutes)&&minutes>=1&&minutes<=20);
  assert.ok(bindings.some(b=>b.name==='STAFF_UI_PROOF_ENABLED'&&b.text==='false'));
  for(const n of ['SESSION_SECRET','OIDC_CLIENT_SECRET','REALM_CLIENT_SECRET','AUTH_STAGING_ACCESS_TOKEN','VMMS_EMPLOYEE_STAGE_CLIENT_SECRET'])
   assert.ok(bindings.some(b=>b.name===n&&b.type==='secret_text'));
  const cfg=config(hd,true);
  cfg.vars.STAFF_UI_PROOF_UNTIL=verifiedWindowEnd(process.env.VMMS_REUSABLE_VERIFIED_RECEIPT,
   {operationId:process.env.VMMS_REUSABLE_OPEN_RECEIPT,sha:process.env.GITHUB_SHA,hyperdriveId:hd.id,minutes});
  await writeFile(process.env.VMMS_UI_PROOF_CONFIG_FILE,JSON.stringify(cfg),{mode:0o600});
 }else{
  await writeFile(process.env.VMMS_UI_PROOF_CONFIG_FILE,JSON.stringify({...config(hd,false),
   workers_dev:false,preview_urls:false,triggers:{crons:[]}}),{mode:0o600});
 }
}
main().catch(()=>{console.error('Window preparation refused. Keep gates closed and inspect exact staging state.');process.exitCode=1;});

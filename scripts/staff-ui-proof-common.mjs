import assert from 'node:assert/strict';
import {resolve} from 'node:path';
export const names={project:'solitary-wind-26014964',branch:'br-twilight-king-bjoj02wg',
 database:'raymond_gray_vmms_employee_stage',owner:'vmms_staging_owner',role:'vmms_staff_ui_proof_worker',
 worker:'raymond-gray-vmms-ui-proof-stage',hyperdrive:'raymond-gray-vmms-ui-proof-stage'};
export const employeeWorkerHyperdrive='54f1c13d23104bb09218dae6e4c2d6d9';
export async function checkEmployeeHyperdrive(){
 const hd=await cf('/hyperdrive/configs/'+employeeWorkerHyperdrive);
 assert.equal(hd.origin.database,names.database);assert.equal(hd.origin.user,'vmms_employee_stage_worker');
 assert.equal(hd.caching.disabled,true);return hd;
}
export function approved(){
 assert.equal(process.env.VMMS_UI_PROOF_APPROVED,'isolated-synthetic-only');
 assert.equal(process.env.VMMS_UI_PROOF_CONFIRM_SHA,process.env.GITHUB_SHA);
}
export async function cf(path,method='GET',body,signal){
 assert.ok(process.env.CLOUDFLARE_ACCOUNT_ID&&process.env.CLOUDFLARE_API_TOKEN);
 const r=await fetch('https://api.cloudflare.com/client/v4/accounts/'+process.env.CLOUDFLARE_ACCOUNT_ID+path,
  {method,...(signal?{signal}:{}),headers:{authorization:'Bearer '+process.env.CLOUDFLARE_API_TOKEN,...(body?{'content-type':'application/json'}:{})},
   ...(body?{body:JSON.stringify(body)}:{})});
 if(!r.ok)throw Object.assign(Error('Cloudflare operation failed'),{status:r.status});
 const json=await r.json();if(json.success!==true)throw Error('Cloudflare operation rejected');return json.result;
}
export async function ownerUri(){
 // The owner enters only this direct staging URI into a protected CI secret.
 // Never include the input or URL parser errors in diagnostics.
 try {
  const uri=new URL(process.env.VMMS_UI_STAGE_OWNER_URI||'');
  if(!['postgres:','postgresql:'].includes(uri.protocol)||
    uri.hostname!=='ep-ancient-snow-bjasmex7.c-3.eu-west-2.aws.neon.tech'||
    (uri.port&&uri.port!=='5432')||decodeURIComponent(uri.username)!==names.owner||
    !uri.password||uri.pathname!=='/'+names.database||uri.hash||
    [...uri.searchParams.keys()].some(k=>!['sslmode','channel_binding'].includes(k))||
    uri.searchParams.getAll('sslmode').length!==1||
    !['require','verify-full'].includes(uri.searchParams.get('sslmode'))||
    uri.searchParams.getAll('channel_binding').length>1||
    (uri.searchParams.has('channel_binding')&&uri.searchParams.get('channel_binding')!=='require'))
   throw Error();
  uri.searchParams.set('sslmode','verify-full');
  return uri;
 }catch{throw Error('Protected isolated staging connection required.');}
}
export async function getHyperdrive(){
 const list=await cf('/hyperdrive/configs');
 const matching=list.filter(x=>x.name===names.hyperdrive);
 assert.equal(matching.length,1);
 const hd=await cf('/hyperdrive/configs/'+matching[0].id);
 assert.equal(hd.origin.database,names.database);assert.equal(hd.origin.user,names.role);
 assert.equal(hd.caching.disabled,true);return hd;
}
export function config(hd,enabled=false){
 const now=Date.now();
 return {name:names.worker,main:resolve('apps/api/src/cloudflare-staff-ui-proof.ts'),
  compatibility_date:'2026-12-23',compatibility_flags:['nodejs_compat','enable_nodejs_http_server_modules'],
  workers_dev:true,preview_urls:false,
  assets:{directory:resolve('apps/web/dist'),binding:'ASSETS',run_worker_first:true,not_found_handling:'single-page-application'},
  hyperdrive:[{binding:'EMPLOYEE_STAGE_DB',id:hd.id},{binding:'EMPLOYEE_WORKER_DB',id:employeeWorkerHyperdrive}],
  services:[{binding:'AUTH_STAGE',service:'raymond-gray-auth-staging'}],
  triggers:{crons:enabled?['* * * * *']:[]},
  vars:enabled?{STAFF_UI_PROOF_ENABLED:'synthetic-only',STAFF_UI_PROOF_FROM:new Date(now-1000).toISOString(),
   STAFF_UI_PROOF_UNTIL:new Date(now+20*60000).toISOString()}:{STAFF_UI_PROOF_ENABLED:'false'}};
}

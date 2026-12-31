// Generate a short-lived staging-only pilot configuration. Deploy explicitly with Wrangler.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
assert.equal(process.env.VMMS_EMPLOYEE_STAGE_WINDOW,'approved-synthetic-only');
const base=new URL('../apps/api/wrangler.employee-stage.jsonc',import.meta.url);
const config=JSON.parse(await readFile(base,'utf8'));
assert.equal(config.name,'raymond-gray-vmms-employee-stage');
assert.equal(config.workers_dev,false);
assert.equal(config.vars.VMMS_EMPLOYEE_STAGE_ENABLED,'disabled');
config.vars.VMMS_EMPLOYEE_STAGE_ENABLED='synthetic-only';
config.vars.VMMS_EMPLOYEE_STAGE_UNTIL=new Date(Date.now()+12*60*1000).toISOString();
if(process.env.VMMS_EMPLOYEE_STAGE_PROOF_FILE){
 const pilot=JSON.parse(await readFile(process.env.VMMS_EMPLOYEE_STAGE_PROOF_FILE,'utf8'));
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
 assert.match(pilot.request,uuid);assert.match(pilot.site,uuid);
 config.vars.VMMS_EMPLOYEE_STAGE_PROOF_REQUEST=pilot.request;
 config.vars.VMMS_EMPLOYEE_STAGE_PROOF_EMAIL='head-'+pilot.site+'@example.test';
}
config.triggers={crons:['* * * * *']};
await writeFile(new URL('../apps/api/wrangler.employee-stage-window.local.jsonc',import.meta.url),JSON.stringify(config,null,2)+'\n',{flag:'wx'});
console.log('Created 12-minute private synthetic staging window configuration.');

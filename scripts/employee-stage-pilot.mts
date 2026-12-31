import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {makePool} from '../apps/api/src/db.js';
import {requestStaffAccountProvisioning,activateStaffAccount,requestStaffInvitationAction} from '../apps/api/src/staff-account-admin.js';
import {assignExistingRole} from '../apps/api/src/workforce.js';

assert.equal(process.env.VMMS_EMPLOYEE_STAGE_PILOT,'approved-synthetic-only');
const dir='/tmp/vmms-employee-stage-custody-20261231';
const owner=makePool((await readFile(dir+'/owner-url','utf8')).trim());
const runtime=makePool((await readFile(dir+'/runtime-url','utf8')).trim());
const mode=process.argv[2];
const expected='raymond_gray_vmms_employee_stage';
try {
 for(const pool of [owner,runtime]){
  const r=(await pool.query('SELECT current_database() db')).rows[0];
  assert.equal(r.db,expected);
 }
 if(mode==='seed'){
  const ids={org:randomUUID(),site:randomUUID(),operator:randomUUID(),admin:randomUUID(),operatorPlacement:randomUUID(),adminPlacement:randomUUID(),otherSite:randomUUID()};
  const c=await owner.connect();
  try{
   await c.query('BEGIN');
   await c.query("SELECT set_config('app.organisation_id',$1,true),set_config('app.site_id',$2,true),set_config('app.actor_id',$3,true)",[ids.org,ids.site,ids.operator]);
   await c.query('INSERT INTO organisations(id,name) VALUES($1,$2)',[ids.org,'Synthetic employee pilot']);
   await c.query('INSERT INTO sites(id,organisation_id,code,name) VALUES($1,$2,$3,$4),($5,$2,$6,$7)',[ids.site,ids.org,'PILOT','Synthetic pilot',ids.otherSite,'OTHER','Synthetic other site']);
   await c.query('INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,$2,$3,$4),($5,$6,$7,$4)',[ids.operator,'pilot-operator-'+ids.operator,'Synthetic Operator','disabled-synthetic-only',ids.admin,'pilot-admin-'+ids.admin,'Synthetic Administrator']);
   await c.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,true),($3,$2,true)',[ids.operator,ids.site,ids.admin]);
   await c.query("INSERT INTO staff_role_placements(id,organisation_id,site_id,staff_user_id,role_code,revision,created_by,updated_by) VALUES($1,$2,$3,$4,'vmms-operator',1,$4,$4),($5,$2,$3,$6,'system-administrator',1,$4,$4)",[ids.operatorPlacement,ids.org,ids.site,ids.operator,ids.adminPlacement,ids.admin]);
   await c.query('COMMIT');
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
  const scope={organisationId:ids.org,siteId:ids.site,actorId:ids.operator};
  const command=randomUUID();
  const body={email:'head-'+ids.site+'@example.test',displayName:'Synthetic Head',siteAccess:'write-enabled' as const,requestedRole:'head-service-centre' as const,reason:'Approved synthetic staging pilot'};
  const created=await requestStaffAccountProvisioning(runtime,scope,command,body);
  assert.deepEqual(await requestStaffAccountProvisioning(runtime,scope,command,body),created);
  await assert.rejects(()=>requestStaffAccountProvisioning(runtime,scope,command,{...body,displayName:'Changed'}));
  await assert.rejects(()=>requestStaffAccountProvisioning(runtime,{...scope,siteId:ids.otherSite},randomUUID(),body));
  await assert.rejects(()=>activateStaffAccount(runtime,scope,randomUUID(),created.id,{expectedVersion:1,reason:'Premature activation denied'}));
  await writeFile(dir+'/pilot.json',JSON.stringify({...ids,request:created.id}),{mode:0o600,flag:'wx'});
  console.log('PASS synthetic scoped request, replay/conflict, cross-site denial and pre-enrollment denial');
 }else{
  const ids=JSON.parse(await readFile(dir+'/pilot.json','utf8'));
  const scope={organisationId:ids.org,siteId:ids.site,actorId:ids.operator};
  const state=async()=> (await owner.query('SELECT state,remote_state,revision FROM staff_account_provisioning_requests WHERE id=$1',[ids.request])).rows[0];
  if(mode==='status'){console.log(JSON.stringify(await state()));}
  else if(mode==='second'||mode==='third'){
   const request=await requestStaffAccountProvisioning(runtime,scope,randomUUID(),{
    email:(mode==='second'?'cancel-':'resend-')+ids.site+'@example.test',displayName:'Synthetic '+mode,
    siteAccess:'read-only',reason:'Approved synthetic cancellation pilot'});
   await writeFile(dir+'/'+mode+'.json',JSON.stringify(request),{mode:0o600,flag:'wx'});
   console.log('PASS '+mode+' synthetic request queued');
  }else if(['second-cancel','second-status','third-resend','third-status','third-cancel'].includes(mode??'')){
   const which=mode!.split('-')[0]!,action=mode!.split('-')[1]!;
   const second=JSON.parse(await readFile(dir+'/'+which+'.json','utf8'));
   const row=(await owner.query('SELECT state,remote_state,revision FROM staff_account_provisioning_requests WHERE id=$1',[second.id])).rows[0];
   if(action==='status')console.log(JSON.stringify(row));
   else{
    const body={action:action as 'cancel'|'resend',expectedVersion:row.revision,reason:'Explicit synthetic '+action};
    const key=randomUUID(),result=await requestStaffInvitationAction(runtime,scope,key,second.id,body);
    assert.deepEqual(await requestStaffInvitationAction(runtime,scope,key,second.id,body),result);
    await assert.rejects(()=>requestStaffInvitationAction(runtime,scope,randomUUID(),second.id,body));
    console.log('PASS synthetic '+action+' queued and replay checked');
   }
  }
  else if(mode==='resend'||mode==='cancel'){
   const s=await state();
   const body={action:mode,expectedVersion:s.revision,reason:'Synthetic pilot '+mode};
   const key=randomUUID();
   const action=await requestStaffInvitationAction(runtime,scope,key,ids.request,body);
   assert.deepEqual(await requestStaffInvitationAction(runtime,scope,key,ids.request,body),action);
   await assert.rejects(()=>requestStaffInvitationAction(runtime,scope,randomUUID(),ids.request,body));
   await assert.rejects(()=>requestStaffInvitationAction(runtime,{...scope,actorId:ids.admin},randomUUID(),ids.request,body));
   console.log('PASS authorized '+mode+' queue, replay and permission denial');
  }else if(mode==='activate'){
   const s=await state();assert.equal(s.remote_state,'enrolled');
   const body={expectedVersion:s.revision,reason:'Explicit synthetic Operator approval'};
   await assert.rejects(()=>activateStaffAccount(runtime,{...scope,actorId:ids.admin},randomUUID(),ids.request,body));
   const key=randomUUID(),activated=await activateStaffAccount(runtime,scope,key,ids.request,body);
   assert.deepEqual(await activateStaffAccount(runtime,scope,key,ids.request,body),activated);
   const noRoles=(await owner.query("SELECT count(*)::int n FROM staff_role_placements WHERE staff_user_id=$1 AND state='active'",[activated.staffUserId])).rows[0].n;
   assert.equal(noRoles,0);
   await writeFile(dir+'/activated.json',JSON.stringify(activated),{mode:0o600,flag:'wx'});
   console.log('PASS Operator-only activation, replay and no automatic role grants');
  }else if(mode==='head'){
   const activated=JSON.parse(await readFile(dir+'/activated.json','utf8'));
   const body={staffUserId:activated.staffUserId,roleCode:'head-service-centre',reportsToPlacementId:null,expectedVersion:0,reason:'Separate synthetic Head appointment'};
   await assert.rejects(()=>assignExistingRole(runtime,scope,randomUUID(),body));
   const key=randomUUID(),adminScope={...scope,actorId:ids.admin};
   const placement=await assignExistingRole(runtime,adminScope,key,body);
   assert.deepEqual(await assignExistingRole(runtime,adminScope,key,body),placement);
   const roles=(await owner.query("SELECT role_code FROM staff_role_placements WHERE staff_user_id=$1 AND state='active'",[activated.staffUserId])).rows.map(r=>r.role_code);
   assert.deepEqual(roles,['head-service-centre']);
   console.log('PASS independent Head placement; Operator, Finance and safety grants not assigned');
  }else throw Error('Unknown mode');
 }
}finally{await runtime.end();await owner.end();}

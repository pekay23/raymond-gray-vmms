import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { Database } from '../src/db.js';
import { changeStaffSiteAccess, listStaffOffboarding } from '../src/staff-site-access.js';

const scope={organisationId:randomUUID(),siteId:randomUUID(),actorId:randomUUID()};
const target=randomUUID(),profile=randomUUID();
const before={id:target,displayName:'Synthetic employee',active:true,canWrite:true,revision:1,protected:false};

function fixture(options:{hr?:boolean;eligible?:boolean;protected?:boolean}={}){
  const calls:{sql:string;args:unknown[]|undefined}[]=[];
  let changed=false;
  const client={
    async query(sql:string,args:unknown[]|undefined){
      calls.push({sql,args});
      const rows=(values:unknown[])=>({rows:values,rowCount:values.length});
      if(/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql)||/set_config|pg_advisory_xact_lock/.test(sql))return rows([]);
      if(/lock_membership/.test(sql))return rows([{can_write:true}]);
      if(/p.role_code='vmms-operator'/.test(sql))return rows([{role_code:'vmms-operator'}]);
      if(/lock_vehicle_hr_grant/.test(sql))return rows([{grant:options.hr===false?null:{id:randomUUID()}}]);
      if(/SELECT fingerprint,response/.test(sql))return rows([]);
      if(/FROM public.vehicle_employee_profiles p/.test(sql))return rows(options.eligible===false?[]:[{profileId:profile}]);
      if(/SELECT u.id,u.display_name/.test(sql))return rows([{...before,protected:options.protected??false,
        ...(changed?{active:false,revision:2}:{})}]);
      if(/change_staff_site_access/.test(sql)){changed=true;return rows([]);}
      if(/INSERT INTO/.test(sql))return rows([]);
      throw Error('Unexpected query '+sql);
    },release(){}
  };
  return {db:{connect:async()=>client} as unknown as Database,calls};
}
const body={expectedVersion:1,active:false,canWrite:true,offboardingProfileId:profile,reason:'Synthetic approved employment end'};

test('offboarding requires current HR authority as well as Operator access',async()=>{
  const {db,calls}=fixture({hr:false});
  await assert.rejects(changeStaffSiteAccess(db,scope,randomUUID(),target,body),{code:'HR_GRANT_REQUIRED'});
  assert.equal(calls.at(-1)?.sql,'ROLLBACK');
  assert.ok(!calls.some(c=>/change_staff_site_access/.test(c.sql)));
  const read=fixture({hr:false});
  await assert.rejects(listStaffOffboarding(read.db,scope,randomUUID()),{code:'HR_GRANT_REQUIRED'});
});

test('offboarding rejects protected, stale, future or unapproved profiles and access restoration',async()=>{
  for(const [options,payload,code] of [
    [{protected:true},body,'PROTECTED_ACCOUNT'],
    [{eligible:false},body,'OFFBOARDING_NOT_CURRENT'],
    [{},{...body,active:true},'OFFBOARDING_ACTION_INVALID'],
    [{},{...body,canWrite:false},'OFFBOARDING_ACTION_INVALID'],
  ] as const){
    const {db,calls}=fixture(options);
    await assert.rejects(changeStaffSiteAccess(db,scope,randomUUID(),target,payload),{code});
    assert.equal(calls.at(-1)?.sql,'ROLLBACK');
    assert.ok(!calls.some(c=>/change_staff_site_access/.test(c.sql)));
  }
});

test('approved current employment end suspends access and writes audit, receipt and outbox atomically',async()=>{
  const {db,calls}=fixture();
  const result=await changeStaffSiteAccess(db,scope,randomUUID(),target,body);
  assert.equal(result.active,false);
  assert.equal(result.revision,2);
  assert.ok(calls.some(c=>/vehicle-hr:/.test(String(c.args))));
  const eligibility=calls.find(c=>/FROM public.vehicle_employee_profiles p/.test(c.sql));
  assert.deepEqual(eligibility?.args,[scope.organisationId,scope.siteId,target,profile]);
  assert.match(eligibility!.sql,/employment_end < .*current_scoped_site_timezone/);
  assert.match(eligibility!.sql,/newer.profile_revision>p.profile_revision/);
  const event=calls.find(c=>/INSERT INTO domain_events/.test(c.sql));
  assert.equal(event?.args?.[7],'staff-account.offboarding-suspended');
  assert.equal(JSON.parse(String(event?.args?.[9])).offboardingProfileId,profile);
  assert.ok(calls.some(c=>/INSERT INTO command_receipts/.test(c.sql)));
  assert.ok(calls.some(c=>/INSERT INTO outbox/.test(c.sql)));
  assert.equal(calls.at(-1)?.sql,'COMMIT');
});

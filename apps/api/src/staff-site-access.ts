import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { runStaffCommand, lockAdvisoryRoots } from './commands.js';
import { type Database, scoped, type Scope, uuid } from './db.js';
import { ApiError } from './errors.js';
import { requireOperatorRole } from './staff-account-admin.js';
import { requireActiveReadMembership, recordSensitiveRead } from './sensitive-read-audit.js';

const itemSchema=z.object({
  id:uuid,displayName:z.string(),active:z.boolean(),canWrite:z.boolean(),revision:z.number().int().positive(),
  protected:z.boolean(),
}).strict();
const inputSchema=z.object({
  expectedVersion:z.number().int().positive(),active:z.boolean(),canWrite:z.boolean(),
  reason:z.string().trim().min(1).max(500),
  offboardingProfileId:uuid.optional(),
}).strict();

// Only an explicitly authorised HR reader may see the minimal offboarding queue.
async function requireOffboardingReader(client:import('pg').PoolClient) {
  const result=await client.query("SELECT public.lock_vehicle_hr_grant('hr.record.read') AS grant");
  if(!result.rows[0]?.grant) throw new ApiError(403,'HR_GRANT_REQUIRED','Current HR record-read authority is required.');
}

const endedProfiles=`SELECT p.id AS "profileId",p.staff_user_id AS "staffUserId",u.display_name AS "displayName",
  m.access_revision AS revision,m.can_write AS "canWrite"
  FROM public.vehicle_employee_profiles p
  JOIN public.vehicle_hr_decisions d ON d.organisation_id=p.organisation_id AND d.site_id=p.site_id
    AND d.request_id=p.id AND d.decision='approved'
  JOIN public.memberships m ON m.site_id=p.site_id AND m.user_id=p.staff_user_id AND m.active
  JOIN public.staff_users u ON u.id=p.staff_user_id AND u.active
  WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.employment_end IS NOT NULL
    AND p.employment_end < (clock_timestamp() AT TIME ZONE public.current_scoped_site_timezone())::date
    AND NOT EXISTS (SELECT 1 FROM public.vehicle_employee_profiles newer
      WHERE newer.organisation_id=p.organisation_id AND newer.site_id=p.site_id
        AND newer.staff_user_id=p.staff_user_id AND newer.profile_revision>p.profile_revision)
    AND NOT EXISTS (SELECT 1 FROM public.staff_role_placements role
      WHERE role.organisation_id=p.organisation_id AND role.site_id=p.site_id
        AND role.staff_user_id=p.staff_user_id AND role.state='active'
        AND role.role_code IN ('vmms-operator','system-administrator'))`;

const offboardingItem=z.object({profileId:uuid,staffUserId:uuid,displayName:z.string(),
  revision:z.number().int().positive(),canWrite:z.boolean()}).strict();

export async function listStaffOffboarding(pool:Database,scope:Scope,requestId:string,page=1) {
  const n=z.number().int().min(1).max(10000).parse(page), size=25;
  return scoped(pool,scope,async client=>{
    await requireActiveReadMembership(client,scope);
    await requireOperatorRole(client,scope);
    await requireOffboardingReader(client);
    const rows=await client.query(endedProfiles+' AND p.staff_user_id<>$3 ORDER BY u.display_name,u.id LIMIT $4 OFFSET $5',
      [scope.organisationId,scope.siteId,scope.actorId,size+1,(n-1)*size]);
    const items=rows.rows.slice(0,size).map(row=>offboardingItem.parse(row));
    await recordSensitiveRead(client,scope,'vehicle-hr-read-prepared',items.length,requestId);
    return {items,page:n,hasMore:rows.rows.length>size};
  });
}

const projection=`SELECT u.id,u.display_name AS "displayName",m.active,m.can_write AS "canWrite",
  m.access_revision AS revision,EXISTS(SELECT 1 FROM public.staff_role_placements p
    WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.staff_user_id=u.id
      AND p.role_code IN ('vmms-operator','system-administrator') AND p.state='active') AS protected
  FROM public.memberships m JOIN public.sites s ON s.id=m.site_id AND s.organisation_id=$1
  JOIN public.staff_users u ON u.id=m.user_id AND u.active WHERE m.site_id=$2`;

export async function listStaffSiteAccess(pool:Database,scope:Scope,requestId:string,page=1,pageSize=25) {
  const n=z.number().int().min(1).max(10000).parse(page);
  const size=z.number().int().min(1).max(50).parse(pageSize);
  return scoped(pool,scope,async client=>{
    await requireActiveReadMembership(client,scope);
    await requireOperatorRole(client,scope);
    const rows=await client.query(projection+' ORDER BY u.display_name,u.id LIMIT $3 OFFSET $4',
      [scope.organisationId,scope.siteId,size+1,(n-1)*size]);
    const items=rows.rows.slice(0,size).map(row=>itemSchema.parse(row));
    await recordSensitiveRead(client,scope,'staff-site-access-read-prepared',items.length,requestId);
    return {items,page:n,hasMore:rows.rows.length>size};
  });
}

export async function changeStaffSiteAccess(pool:Database,scope:Scope,commandId:string,targetId:string,input:z.input<typeof inputSchema>) {
  const target=uuid.parse(targetId), body=inputSchema.parse(input);
  return runStaffCommand(pool,{
    scope,commandId,operation:body.offboardingProfileId?'staff-account.offboarding-suspended':'staff-account.site-access-changed',targetAggregateId:target,
    payload:{target,...body},responseSchema:itemSchema,
    lockSerializationRoots:client=>lockAdvisoryRoots(client,[
      `workforce:${scope.organisationId}:${scope.siteId}`,
      ...(body.offboardingProfileId?[`vehicle-hr:${scope.organisationId}:${scope.siteId}:${target}`]:[]),
    ]),
    authorize:async(client,membership)=>{
      if(!membership.canWrite) throw new ApiError(403,'READ_ONLY','Your site access is read-only.');
      await requireOperatorRole(client,scope);
      if(body.offboardingProfileId) await requireOffboardingReader(client);
    },
    apply:async client=>{
      const before=await client.query(projection+' AND u.id=$3',[scope.organisationId,scope.siteId,target]);
      if(!before.rowCount) throw new ApiError(404,'SITE_ACCOUNT_NOT_FOUND','This staff account is not available at this site.');
      const previous=itemSchema.parse(before.rows[0]);
      if(previous.protected||target===scope.actorId) throw new ApiError(403,'PROTECTED_ACCOUNT','Operator access requires the controlled recovery process.');
      if(body.offboardingProfileId) {
        if(body.active||body.canWrite!==previous.canWrite)
          throw new ApiError(409,'OFFBOARDING_ACTION_INVALID','Offboarding only suspends existing site access.');
        const eligible=await client.query(endedProfiles+' AND p.staff_user_id=$3 AND p.id=$4',
          [scope.organisationId,scope.siteId,target,body.offboardingProfileId]);
        if(!eligible.rowCount) throw new ApiError(409,'OFFBOARDING_NOT_CURRENT',
          'The approved employment end is not current or has not passed. Refresh the offboarding queue.');
      }
      try {
        await client.query('SELECT public.change_staff_site_access($1,$2,$3,$4)',
          [target,body.expectedVersion,body.active,body.canWrite]);
      } catch(error) {
        const code=(error as {code?:string}).code;
        if(code==='40001') throw new ApiError(409,'STALE_VERSION','Site access changed. Refresh and review the current access.');
        if(code==='42501') throw new ApiError(403,'PROTECTED_ACCOUNT','This site access change is not permitted.');
        if(code==='P0002') throw new ApiError(404,'SITE_ACCOUNT_NOT_FOUND','This staff account is not available at this site.');
        throw error;
      }
      const id=randomUUID();
      await client.query(`INSERT INTO public.aggregate_roots(id,organisation_id,site_id,aggregate_type)
        VALUES($1,$2,$3,'staff-site-access')`,[id,scope.organisationId,scope.siteId]);
      const after=await client.query(projection+' AND u.id=$3',[scope.organisationId,scope.siteId,target]);
      const next=itemSchema.parse(after.rows[0]);
      return {aggregateId:id,aggregateType:'staff-site-access',version:1,
        previous:body.offboardingProfileId?{...previous,offboardingProfileId:body.offboardingProfileId}:previous,next,reason:body.reason};
    },
    project:async client=>{
      const row=await client.query(projection+' AND u.id=$3',[scope.organisationId,scope.siteId,target]);
      return row.rows[0];
    },
  });
}

export async function readStaffAccountAudit(pool:Database,scope:Scope,requestId:string,page=1) {
  const n=z.number().int().min(1).max(10000).parse(page), size=25;
  return scoped(pool,scope,async client=>{
    await requireActiveReadMembership(client,scope);
    await requireOperatorRole(client,scope);
    const rows=await client.query(`SELECT e.id,e.event_type AS "eventType",e.created_at AS "createdAt",
      u.display_name AS "actorName",e.aggregate_version AS version
      FROM public.domain_events e JOIN public.staff_users u ON u.id=e.actor_id
      WHERE e.organisation_id=$1 AND e.site_id=$2
        AND e.event_type IN ('staff-account.provisioning-requested','staff-account.site-access-changed','staff-account.activated','staff-account.offboarding-suspended')
      ORDER BY e.created_at DESC,e.id DESC LIMIT $3 OFFSET $4`,
    [scope.organisationId,scope.siteId,size+1,(n-1)*size]);
    const schema=z.object({id:uuid,eventType:z.enum(['staff-account.provisioning-requested','staff-account.site-access-changed','staff-account.activated','staff-account.offboarding-suspended']),
      createdAt:z.union([z.date(),z.iso.datetime({offset:true})]).transform(v=>v instanceof Date?v.toISOString():v),
      actorName:z.string(),version:z.number().int().positive()}).strict();
    const items=rows.rows.slice(0,size).map(row=>schema.parse(row));
    await recordSensitiveRead(client,scope,'staff-account-audit-read-prepared',items.length,requestId);
    return {items,page:n,hasMore:rows.rows.length>size};
  });
}

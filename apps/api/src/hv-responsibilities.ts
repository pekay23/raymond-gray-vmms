import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {z} from 'zod';
import {type Database,type Scope,scoped,uuid} from './db.js';
import {lockAdvisoryRoots,runStaffCommand} from './commands.js';
import {ApiError} from './errors.js';
import {recordSensitiveRead,requireActiveReadMembership} from './sensitive-read-audit.js';

export const hvResponsibility=z.enum(['assessor','permit-issuer','independent-reviewer','supervisor']);
export const hvAssignmentInput=z.object({
 staffId:uuid,responsibility:hvResponsibility,expectedVersion:z.number().int().nonnegative(),
 state:z.enum(['nominated','withdrawn']),scopeReference:z.string().trim().min(1).max(500),
 reason:z.string().trim().min(1).max(1000),
}).strict();
const item=z.object({
 assignmentId:uuid,staffId:uuid,staffName:z.string(),responsibility:hvResponsibility,
 version:z.number().int().positive(),state:z.enum(['nominated','withdrawn']),
 scopeReference:z.string(),reason:z.string(),assignedBy:z.string(),recordedAt:z.string(),
}).strict();
const projection=`SELECT a.assignment_id AS "assignmentId",a.staff_user_id AS "staffId",
 u.display_name AS "staffName",a.responsibility,a.revision AS version,a.state,
 a.scope_reference AS "scopeReference",a.reason,by_user.display_name AS "assignedBy",
 a.recorded_at AS "recordedAt" FROM public.hv_responsibility_assignments a
 JOIN public.staff_users u ON u.id=a.staff_user_id
 JOIN public.staff_users by_user ON by_user.id=a.assigned_by
 WHERE a.organisation_id=$1 AND a.site_id=$2`;
function project(row:Record<string,unknown>){
 return item.parse({...row,recordedAt:row.recordedAt instanceof Date?row.recordedAt.toISOString():row.recordedAt});
}
async function requireManager(c:PoolClient,s:Scope){
 const r=await c.query(`SELECT 1 FROM public.staff_role_placements p
  JOIN public.staff_role_profiles r ON r.code=p.role_code AND r.active
  JOIN public.staff_users u ON u.id=p.staff_user_id AND u.active
  WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.staff_user_id=$3 AND p.state='active'
   AND p.role_code IN ('head-service-centre','system-administrator') LIMIT 1`,
  [s.organisationId,s.siteId,s.actorId]);
 if(!r.rowCount)throw new ApiError(403,'HV_CONFIGURATION_ROLE_REQUIRED','The Head or System Administrator manages HV nominations.');
}
export async function readHvResponsibilities(db:Database,s:Scope,requestId:string,page=1,search='',staffPage=1){
 const p=z.number().int().min(1).max(10000).parse(page);
 const sp=z.number().int().min(1).max(10000).parse(staffPage);
 const q=z.string().trim().max(120).parse(search),size=50;
 return scoped(db,s,async c=>{
  await requireActiveReadMembership(c,s);
  await lockAdvisoryRoots(c,[`workforce:${s.organisationId}:${s.siteId}`]);
  await requireManager(c,s);
  const rows=await c.query(projection+` AND NOT EXISTS(SELECT 1 FROM public.hv_responsibility_assignments n
   WHERE n.organisation_id=a.organisation_id AND n.site_id=a.site_id AND n.staff_user_id=a.staff_user_id
    AND n.responsibility=a.responsibility AND n.revision>a.revision)
   ORDER BY u.display_name,a.responsibility,a.assignment_id LIMIT $3 OFFSET $4`,
   [s.organisationId,s.siteId,size+1,(p-1)*size]);
  const staff=await c.query(`SELECT u.id,u.display_name AS name,coalesce(v.versions,'{}'::jsonb) AS versions FROM public.memberships m
   JOIN public.sites site ON site.id=m.site_id AND site.organisation_id=$1
   JOIN public.staff_users u ON u.id=m.user_id AND u.active
   LEFT JOIN LATERAL (SELECT jsonb_object_agg(x.responsibility,x.revision) AS versions FROM
    (SELECT DISTINCT ON (responsibility) responsibility,revision FROM public.hv_responsibility_assignments a
     WHERE a.organisation_id=$1 AND a.site_id=$2 AND a.staff_user_id=u.id ORDER BY responsibility,revision DESC) x) v ON true
   WHERE m.site_id=$2 AND m.active AND m.can_write AND position(lower($3) in lower(u.display_name))>0
   ORDER BY u.display_name,u.id LIMIT $4 OFFSET $5`,[s.organisationId,s.siteId,q,size+1,(sp-1)*size]);
  const policies=await c.query(`SELECT p.id,p.task_class AS "taskClass",d.title FROM public.vehicle_technical_policy_packages p
   JOIN public.controlled_document_revisions d ON d.organisation_id=p.organisation_id AND d.site_id=p.site_id
    AND d.id=p.instruction_revision_id WHERE p.organisation_id=$1 AND p.site_id=$2
    AND p.state='approved' AND p.g2_requirements->>'highVoltage'='true'
   ORDER BY p.task_class,d.title LIMIT 100`,[s.organisationId,s.siteId]);
  const assignments=rows.rows.slice(0,size).map(project);
  const candidates=z.array(z.object({id:uuid,name:z.string(),versions:z.partialRecord(hvResponsibility,z.number().int().positive())})).parse(staff.rows.slice(0,size));
  await recordSensitiveRead(c,s,'hv-responsibilities-read-prepared',Math.min(100,assignments.length+candidates.length+(policies.rowCount??0)),requestId);
  return {assignments,candidates,policies:policies.rows,page:p,staffPage:sp,hasMore:rows.rowCount!>size,hasMoreStaff:staff.rowCount!>size};
 });
}
export async function assignHvResponsibility(db:Database,s:Scope,key:string,raw:unknown){
 const body=hvAssignmentInput.parse(raw);
 let assignmentId:string;
 return runStaffCommand(db,{
  scope:s,commandId:key,operation:'hv.responsibility-nomination-recorded',targetAggregateId:body.staffId,
  payload:body,responseSchema:item,
  lockSerializationRoots:c=>lockAdvisoryRoots(c,[`hv-nominations:${s.organisationId}:${s.siteId}`,`workforce:${s.organisationId}:${s.siteId}`]),
  authorize:async(c,m)=>{
   if(!m.canWrite)throw new ApiError(403,'READ_ONLY','Writable membership required.');
   await requireManager(c,s);
  },
  apply:async c=>{
   const current=await c.query(`SELECT assignment_id,revision,state FROM public.hv_responsibility_assignments
    WHERE organisation_id=$1 AND site_id=$2 AND staff_user_id=$3 AND responsibility=$4
    ORDER BY revision DESC LIMIT 1`,[s.organisationId,s.siteId,body.staffId,body.responsibility]);
   const previous=current.rows[0],version=previous?.revision??0;
   if(version!==body.expectedVersion)throw new ApiError(409,'STALE_VERSION','The nomination changed. Refresh before editing.');
   if(body.state==='withdrawn'&&(!previous||previous.state==='withdrawn'))
    throw new ApiError(409,'NOMINATION_NOT_ACTIVE','There is no active nomination to withdraw.');
   if(body.state==='nominated'){
    const active=await c.query('SELECT public.lock_g2_active_staff($1) AS active',[body.staffId]);
    if(active.rows[0]?.active!==true)throw new ApiError(409,'STAFF_UNAVAILABLE','Choose an active staff member with writable site access.');
   }
   assignmentId=previous?.assignment_id??randomUUID();
   if(!previous)await c.query(`INSERT INTO public.aggregate_roots(id,organisation_id,site_id,aggregate_type)
    VALUES($1,$2,$3,'hv-responsibility')`,[assignmentId,s.organisationId,s.siteId]);
   await c.query(`INSERT INTO public.hv_responsibility_assignments
    (id,organisation_id,site_id,assignment_id,staff_user_id,responsibility,revision,state,scope_reference,reason,assigned_by)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [randomUUID(),s.organisationId,s.siteId,assignmentId,body.staffId,body.responsibility,version+1,
     body.state,body.scopeReference,body.reason,s.actorId]);
   return {aggregateId:assignmentId,aggregateType:'hv-responsibility',version:version+1,
    previous:{version,state:previous?.state??null},next:{assignmentId,version:version+1,...body},reason:body.reason};
  },
  project:async(c,m)=>{
   const r=await c.query(projection+' AND a.assignment_id=$3 AND a.revision=$4',
    [s.organisationId,s.siteId,m.aggregateId,m.version]);
   return project(r.rows[0]);
  },
 });
}

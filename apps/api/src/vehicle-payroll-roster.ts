import { z } from 'zod';
import { payrollLocks } from './vehicle-payroll-calculations.js';
import { runStaffCommand, lockAdvisoryRoots } from './commands.js';
import type { Database, Scope } from './db.js';
import { uuid } from './db.js';
import { ApiError } from './errors.js';

const rosterInput=z.object({
 periodId:uuid,employeeId:uuid,
 eligibilityClass:z.enum(['technician','manager']),
 eligibleFrom:z.iso.date(),eligibleUntil:z.iso.date().nullable(),
 basisReference:z.string().trim().min(1).max(500),
}).strict().refine(v=>v.eligibleUntil===null||v.eligibleUntil>v.eligibleFrom);
const rosterResult=z.object({proposalId:uuid,state:z.enum(['draft','approved'])});

async function grant(client:import('pg').PoolClient,capability:string){
 const found=await client.query('SELECT public.lock_vehicle_payroll_grant($1) AS grant',[capability]);
 if(!found.rows[0]?.grant) throw new ApiError(403,'PAYROLL_GRANT_REQUIRED','Current roster authority is required.');
}

export async function proposeVehiclePayrollRoster(
 pool:Database,scope:Scope,commandId:string,raw:z.input<typeof rosterInput>,
){
 const input=rosterInput.parse(raw),proposalId=uuid.parse(commandId);
 return runStaffCommand(pool,{
  scope,commandId,operation:'payroll.roster-proposed',targetAggregateId:proposalId,
  payload:input,responseSchema:rosterResult,
  lockSerializationRoots:client=>lockAdvisoryRoots(client,[...payrollLocks(scope),`payroll-roster:${scope.organisationId}:${scope.siteId}:${input.periodId}:${input.employeeId}`]),
  authorize:async(client,membership)=>{
   if(!membership.canWrite) throw new ApiError(403,'READ_ONLY','Write access is required.');
   await grant(client,'payroll.roster.prepare');
   await grant(client,'payroll.period.read');
  },
  apply:async client=>{
   const period=await client.query(
    `SELECT period_start,period_end,state FROM public.remuneration_periods
     WHERE organisation_id=$1 AND site_id=$2 AND id=$3 FOR SHARE`,
    [scope.organisationId,scope.siteId,input.periodId]);
   if(!period.rowCount||period.rows[0].state!=='draft')
    throw new ApiError(409,'PERIOD_NOT_DRAFT','A draft period is required.');
   if(input.eligibleFrom<period.rows[0].period_start.toISOString().slice(0,10)
      ||(input.eligibleUntil&&input.eligibleUntil>period.rows[0].period_end.toISOString().slice(0,10)))
    throw new ApiError(409,'ROSTER_OUTSIDE_PERIOD','Eligibility dates must fit the period.');
   await client.query(
    "INSERT INTO public.aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'payroll-roster-proposal')",
    [proposalId,scope.organisationId,scope.siteId]);
   await client.query(
    `INSERT INTO public.vehicle_payroll_roster_proposals
      (id,organisation_id,site_id,period_id,employee_id,eligibility_class,
       eligible_from,eligible_until,basis_reference,prepared_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [proposalId,scope.organisationId,scope.siteId,input.periodId,input.employeeId,
     input.eligibilityClass,input.eligibleFrom,input.eligibleUntil,input.basisReference,scope.actorId]);
   return {aggregateId:proposalId,aggregateType:'payroll-roster-proposal',version:1,
    previous:null,next:{state:'draft',...input},reason:input.basisReference};
  },
  project:async()=>({proposalId,state:'draft' as const}),
 });
}

export async function approveVehiclePayrollRoster(
 pool:Database,scope:Scope,commandId:string,proposalIdRaw:string,reasonRaw:string,
){
 const proposalId=uuid.parse(proposalIdRaw),reason=z.string().trim().min(1).max(500).parse(reasonRaw);
 return runStaffCommand(pool,{
  scope,commandId,operation:'payroll.roster-approved',targetAggregateId:proposalId,
  payload:{proposalId,reason},responseSchema:rosterResult,
  lockSerializationRoots:async client=>{
   const found=await client.query(
    'SELECT period_id,employee_id FROM public.vehicle_payroll_roster_proposals WHERE organisation_id=$1 AND site_id=$2 AND id=$3',
    [scope.organisationId,scope.siteId,proposalId],
   );
   if(!found.rowCount) throw new ApiError(404,'NOT_FOUND','Roster proposal is unavailable.');
   await lockAdvisoryRoots(client,[...payrollLocks(scope),`payroll-roster:${scope.organisationId}:${scope.siteId}:${found.rows[0].period_id}:${found.rows[0].employee_id}`,`payroll-roster-proposal:${proposalId}`]);
  },
  authorize:async(client,membership)=>{
   if(!membership.canWrite) throw new ApiError(403,'READ_ONLY','Write access is required.');
   await grant(client,'payroll.roster.approve');
   await grant(client,'payroll.period.read');
  },
  apply:async client=>{
   const found=await client.query(
    `SELECT p.* FROM public.vehicle_payroll_roster_proposals p
      JOIN public.remuneration_periods r
        ON r.organisation_id=p.organisation_id AND r.site_id=p.site_id AND r.id=p.period_id
     WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.id=$3 AND r.state='draft'`,
    [scope.organisationId,scope.siteId,proposalId]);
   if(!found.rowCount) throw new ApiError(409,'ROSTER_UNAVAILABLE','Draft roster proposal is unavailable.');
   const p=found.rows[0];
   if(p.prepared_by===scope.actorId) throw new ApiError(403,'SEPARATE_APPROVER_REQUIRED','A second person must approve the roster.');
   const old=await client.query(
    `SELECT coalesce(max(revision),0) AS revision FROM public.vehicle_payroll_roster_revisions
     WHERE organisation_id=$1 AND site_id=$2 AND period_id=$3 AND employee_id=$4`,
    [scope.organisationId,scope.siteId,p.period_id,p.employee_id]);
   const revision=Number(old.rows[0].revision)+1;
   await client.query(
    `INSERT INTO public.vehicle_payroll_roster_revisions
      (id,organisation_id,site_id,period_id,employee_id,eligibility_class,
       eligible_from,eligible_until,revision,basis_reference,approved_by,approved_at,proposal_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,clock_timestamp(),$12)`,
    [uuid.parse(commandId),scope.organisationId,scope.siteId,p.period_id,p.employee_id,
     p.eligibility_class,p.eligible_from,p.eligible_until,revision,p.basis_reference,scope.actorId,proposalId]);
   return {aggregateId:proposalId,aggregateType:'payroll-roster-proposal',version:2,
    previous:{state:'draft'},next:{state:'approved',revision},reason};
  },
  project:async()=>({proposalId,state:'approved' as const}),
 });
}

import { hasEvShareRevocations } from './ev-report-sharing.js';
import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { type Database, type Scope, uuid } from './db.js';
import { lockWorkOrderRoot, runStaffCommand } from './commands.js';
import { ApiError } from './errors.js';
import { assessEvReportReadiness, evAssessmentContentSchema } from './ev-assessment.js';
import { createSignedEvReport } from './ev-report-document.js';
import { validateEvReportTemplate } from './ev-assessment-templates.js';

const responseSchema=z.object({id:uuid,version:z.number().int().positive(),revision:z.number().int().positive(),state:z.enum(['draft','issued'])});
export const saveEvReportDraftSchema=z.object({
  expectedVersion:z.number().int().positive(),content:evAssessmentContentSchema,
  reason:z.string().trim().min(1).max(1000),
}).strict();
export const issueEvReportSchema=z.object({
  expectedVersion:z.number().int().positive(),draftRevision:z.number().int().positive(),
  reviewReason:z.string().trim().min(1).max(1000),
}).strict();

async function currentGrant(client:PoolClient,capability:string) {
  const rows=await client.query('SELECT public.lock_vehicle_operation_grant($1) AS snapshot',[capability]);
  if(!rows.rows[0]?.snapshot) throw new ApiError(403,'EV_GRANT_REQUIRED','Current assessment authority is required.');
  const snapshot=rows.rows[0].snapshot;
  return z.object({id:uuid,grant_revision:z.number().int().positive()}).parse(snapshot);
}

async function lockCase(client:PoolClient,scope:Scope,caseId:string) {
  const rows=await client.query('SELECT version,work_order_id FROM ev_assessment_cases WHERE organisation_id=$1 AND site_id=$2 AND id=$3 FOR UPDATE',
    [scope.organisationId,scope.siteId,caseId]);
  if(!rows.rowCount) throw new ApiError(404,'CASE_NOT_FOUND','The assessment case is unavailable at this site.');
  return z.object({version:z.number().int().positive(),work_order_id:uuid}).parse(rows.rows[0]);
}

export async function saveEvReportDraft(pool:Database,scope:Scope,key:string,caseId:string,raw:z.input<typeof saveEvReportDraftSchema>) {
  const body=saveEvReportDraftSchema.parse(raw);
  let current:{version:number;work_order_id:string};
  return runStaffCommand(pool,{
    scope,commandId:key,operation:'ev-assessment.draft-saved',targetAggregateId:caseId,payload:body,responseSchema,
    lockSerializationRoots:async client=>{current=await lockCase(client,scope,caseId);},
    authorize:async(client,membership)=>{
      if(!membership.canWrite) throw new ApiError(403,'READ_ONLY','Writable site membership is required.');
      await currentGrant(client,'ev.assessment.draft');
    },
    apply:async client=>{
      if(current.version!==body.expectedVersion) throw new ApiError(409,'STALE_VERSION','The assessment changed. Refresh before saving.',current.version);
      const latest=await client.query('SELECT COALESCE(max(revision),0)::int AS revision FROM ev_assessment_revisions WHERE organisation_id=$1 AND site_id=$2 AND case_id=$3',
        [scope.organisationId,scope.siteId,caseId]);
      const revision=z.object({revision:z.number().int().nonnegative()}).parse(latest.rows[0]).revision+1;
      const content=JSON.stringify(body.content),hash=createHash('sha256').update(content).digest('hex');
      await client.query(`INSERT INTO ev_assessment_revisions
        (id,organisation_id,site_id,case_id,revision,state,content,content_sha256,reason,actor_id,command_id)
        VALUES($1,$2,$3,$4,$5,'draft',$6,$7,$8,$9,$10)`,
        [randomUUID(),scope.organisationId,scope.siteId,caseId,revision,content,hash,body.reason,scope.actorId,key]);
      await client.query('UPDATE ev_assessment_cases SET version=$4 WHERE organisation_id=$1 AND site_id=$2 AND id=$3',
        [scope.organisationId,scope.siteId,caseId,current.version+1]);
      return {aggregateId:caseId,aggregateType:'ev-assessment',version:current.version+1,previous:{version:current.version},
        next:{id:caseId,version:current.version+1,revision,state:'draft'},reason:body.reason};
    },
    project:async(_client,mutation)=>responseSchema.parse(mutation.next),
  });
}

export async function issueEvReport(pool:Database,scope:Scope,key:string,caseId:string,raw:z.input<typeof issueEvReportSchema>) {
  const body=issueEvReportSchema.parse(raw);
  let current:{version:number;work_order_id:string};
  let grant:{id:string;grant_revision:number};
  return runStaffCommand(pool,{
    scope,commandId:key,operation:'ev-assessment.report-issued',targetAggregateId:caseId,payload:body,responseSchema,
    lockSerializationRoots:async client=>{
      current=await lockCase(client,scope,caseId);
      await lockWorkOrderRoot(client,scope,current.work_order_id);
    },
    authorize:async(client,membership)=>{
      if(!membership.canWrite) throw new ApiError(403,'READ_ONLY','Writable site membership is required.');
      grant=await currentGrant(client,'ev.assessment.issue');
    },
    apply:async client=>{
      if(current.version!==body.expectedVersion) throw new ApiError(409,'STALE_VERSION','The assessment changed. Refresh before issuing.',current.version);
      const draft=await client.query(`SELECT revision,content,actor_id FROM ev_assessment_revisions
        WHERE organisation_id=$1 AND site_id=$2 AND case_id=$3 AND revision=$4 AND state='draft'`,
        [scope.organisationId,scope.siteId,caseId,body.draftRevision]);
      if(!draft.rowCount) throw new ApiError(409,'DRAFT_NOT_FOUND','The selected draft is unavailable.');
      const row=z.object({revision:z.number().int().positive(),content:evAssessmentContentSchema,actor_id:uuid}).parse(draft.rows[0]);
      if(row.actor_id===scope.actorId) throw new ApiError(409,'INDEPENDENT_REVIEW_REQUIRED','A different authorised reviewer must issue the report.');
      const readiness=assessEvReportReadiness(row.content);
      if(!readiness.ready) throw new ApiError(409,'ASSESSMENT_INCOMPLETE',readiness.blockers.join('; '));
      await validateEvReportTemplate(client,scope,current.work_order_id,row.content);
      const holds=await client.query(`SELECT 1 FROM holds h WHERE h.organisation_id=$1 AND h.site_id=$2
        AND h.work_order_id=$3 AND NOT EXISTS (SELECT 1 FROM work_order_hold_resolutions r
          WHERE r.organisation_id=h.organisation_id AND r.site_id=h.site_id
            AND r.work_order_id=h.work_order_id AND r.hold_id=h.id) LIMIT 1`,
        [scope.organisationId,scope.siteId,current.work_order_id]);
      if(holds.rowCount) throw new ApiError(409,'SAFETY_HOLD_OPEN','Resolve the outstanding hold before issuing the report.');
      const latest=await client.query('SELECT COALESCE(max(revision),0)::int AS revision FROM ev_assessment_revisions WHERE organisation_id=$1 AND site_id=$2 AND case_id=$3',
        [scope.organisationId,scope.siteId,caseId]);
      const latestRevision=z.object({revision:z.number().int().nonnegative()}).parse(latest.rows[0]).revision;
      if (latestRevision!==body.draftRevision) throw new ApiError(409,'STALE_DRAFT','A newer assessment revision exists. Review the latest draft.');
      const revision=latestRevision+1;
      const content=JSON.stringify(row.content),hash=createHash('sha256').update(content).digest('hex');
      const context=await client.query(`SELECT w.reference,w.odometer_km,v.make,v.model,v.vin,v.registration,
        a.display_name AS assessor_name,r.display_name AS reviewer_name
        FROM public.work_orders w JOIN public.vehicles v ON v.organisation_id=w.organisation_id AND v.id=w.vehicle_id
        JOIN public.staff_users a ON a.id=$4 JOIN public.staff_users r ON r.id=$5
        WHERE w.organisation_id=$1 AND w.site_id=$2 AND w.id=$3`,
        [scope.organisationId,scope.siteId,current.work_order_id,row.actor_id,scope.actorId]);
      if(!context.rowCount) throw new ApiError(409,'REPORT_CONTEXT_MISSING','Vehicle and sign-off details are required.');
      const details=context.rows[0] as {reference:string;odometer_km:number;make:string;model:string;vin:string;
        registration:string;assessor_name:string;reviewer_name:string};
      const issuedAt=new Date().toISOString();
      const artifact=await createSignedEvReport({caseId,revision,issuedAt,workOrderReference:details.reference,
        vehicle:{make:details.make,model:details.model,vin:details.vin,registration:details.registration,mileageKm:details.odometer_km},
        assessor:{id:row.actor_id,name:details.assessor_name},reviewer:{id:scope.actorId,name:details.reviewer_name},content:row.content});
      await client.query(`INSERT INTO ev_assessment_revisions
        (id,organisation_id,site_id,case_id,revision,state,content,content_sha256,reason,actor_id,
         reviewer_grant_id,reviewer_grant_revision,command_id,created_at)
        VALUES($1,$2,$3,$4,$5,'issued',$6,$7,$8,$9,$10,$11,$12,$13)`,
        [randomUUID(),scope.organisationId,scope.siteId,caseId,revision,content,hash,body.reviewReason,
          scope.actorId,grant.id,grant.grant_revision,key,issuedAt]);
      await client.query(`INSERT INTO public.ev_assessment_artifacts
        (organisation_id,site_id,case_id,revision,pdf,sha256,signature,key_id,public_key_pem,created_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [scope.organisationId,scope.siteId,caseId,revision,artifact.pdf,artifact.sha256,artifact.signature,
          artifact.keyId,artifact.publicKeyPem,issuedAt]);
      const revocationsAvailable=await hasEvShareRevocations(client);
      await client.query(`INSERT INTO public.ev_report_supersession_notices(organisation_id,site_id,share_id,case_id,new_revision)
        SELECT organisation_id,site_id,id,case_id,$4 FROM public.ev_report_shares
        WHERE organisation_id=$1 AND site_id=$2 AND case_id=$3 AND revision<$4
          ${revocationsAvailable?`AND NOT EXISTS (SELECT 1 FROM public.ev_report_share_revocations v
            WHERE v.organisation_id=ev_report_shares.organisation_id AND v.site_id=ev_report_shares.site_id AND v.share_id=ev_report_shares.id)`:''}`,
        [scope.organisationId,scope.siteId,caseId,revision]);
      await client.query('UPDATE ev_assessment_cases SET version=$4 WHERE organisation_id=$1 AND site_id=$2 AND id=$3',
        [scope.organisationId,scope.siteId,caseId,current.version+1]);
      return {aggregateId:caseId,aggregateType:'ev-assessment',version:current.version+1,previous:{version:current.version,draftRevision:body.draftRevision},
        next:{id:caseId,version:current.version+1,revision,state:'issued'},reason:body.reviewReason};
    },
    project:async(_client,mutation)=>responseSchema.parse(mutation.next),
  });
}

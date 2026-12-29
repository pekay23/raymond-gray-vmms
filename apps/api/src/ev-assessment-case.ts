import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { type Database, type Scope, scoped, uuid } from './db.js';
import { lockWorkOrderRoot, runStaffCommand } from './commands.js';
import { ApiError } from './errors.js';
import { requireActiveReadMembership, recordSensitiveRead } from './sensitive-read-audit.js';
import { evAssessmentContentSchema } from './ev-assessment.js';
import { verifyStoredEvReport } from './ev-report-document.js';
import { hasEvShareRevocations } from './ev-report-sharing.js';

export const createEvAssessmentSchema=z.object({
  expectedWorkOrderVersion:z.number().int().positive(),reason:z.string().trim().min(1).max(1000),
}).strict();
const createdSchema=z.object({id:uuid,workOrderId:uuid,version:z.literal(1)});

export async function createEvAssessment(pool:Database,scope:Scope,commandId:string,workOrderId:string,
  raw:z.input<typeof createEvAssessmentSchema>) {
  const body=createEvAssessmentSchema.parse(raw),id=randomUUID();
  return runStaffCommand(pool,{
    scope,commandId,operation:'ev-assessment.created',targetAggregateId:workOrderId,payload:body,responseSchema:createdSchema,
    lockSerializationRoots:client=>lockWorkOrderRoot(client,scope,workOrderId),
    authorize:async(client,membership)=>{
      if(!membership.canWrite) throw new ApiError(403,'READ_ONLY','Writable site membership is required.');
      const grant=await client.query('SELECT public.lock_vehicle_operation_grant($1) AS snapshot',['ev.assessment.draft']);
      if(!grant.rows[0]?.snapshot) throw new ApiError(403,'EV_GRANT_REQUIRED','Current assessment authority is required.');
    },
    apply:async client=>{
      const order=await client.query('SELECT version,service_kind FROM public.work_orders WHERE organisation_id=$1 AND site_id=$2 AND id=$3',
        [scope.organisationId,scope.siteId,workOrderId]);
      if(order.rows[0]?.version!==body.expectedWorkOrderVersion) throw new ApiError(409,'STALE_VERSION','Refresh the work order.');
      if(order.rows[0]?.service_kind!=='ev-assessment') throw new ApiError(409,'ASSESSMENT_ORDER_REQUIRED','Use an EV assessment work order.');
      const existing=await client.query('SELECT id FROM public.ev_assessment_cases WHERE organisation_id=$1 AND site_id=$2 AND work_order_id=$3',
        [scope.organisationId,scope.siteId,workOrderId]);
      if(existing.rowCount) throw new ApiError(409,'ASSESSMENT_EXISTS','An assessment already exists for this work order.');
      await client.query("INSERT INTO public.aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'ev-assessment')",
        [id,scope.organisationId,scope.siteId]);
      await client.query('INSERT INTO public.ev_assessment_cases(id,organisation_id,site_id,work_order_id,version) VALUES($1,$2,$3,$4,1)',
        [id,scope.organisationId,scope.siteId,workOrderId]);
      return {aggregateId:id,aggregateType:'ev-assessment',version:1,previous:{},next:{id,workOrderId,version:1},reason:body.reason};
    },
    project:async()=>({id,workOrderId,version:1 as const}),
  });
}

export async function readEvAssessment(pool:Database,scope:Scope,caseId:string,requestId:string) {
  return scoped(pool,scope,async client=>{
    await requireActiveReadMembership(client,scope);
    const c=await client.query('SELECT id,work_order_id,version FROM public.ev_assessment_cases WHERE organisation_id=$1 AND site_id=$2 AND id=$3',
      [scope.organisationId,scope.siteId,caseId]);
    if(!c.rowCount) throw new ApiError(404,'CASE_NOT_FOUND','The assessment is unavailable.');
    const revisions=await client.query(`SELECT r.revision,r.state,r.content,r.actor_id,r.created_at,u.display_name AS actor_name
      FROM public.ev_assessment_revisions r LEFT JOIN public.staff_users u ON u.id=r.actor_id
      WHERE r.organisation_id=$1 AND r.site_id=$2 AND r.case_id=$3 ORDER BY r.revision DESC LIMIT 100`,
      [scope.organisationId,scope.siteId,caseId]);
    const decisions=await client.query(`SELECT id,issued_revision,decision,insurer_reference,reason,created_at
      FROM public.ev_assessment_insurer_decisions WHERE organisation_id=$1 AND site_id=$2 AND case_id=$3
      ORDER BY created_at DESC LIMIT 100`,[scope.organisationId,scope.siteId,caseId]);
    const postRepair=await client.query(`SELECT revision,assessment_revision,repair_order_id,created_at FROM public.ev_post_repair_reports
      WHERE organisation_id=$1 AND site_id=$2 AND case_id=$3 ORDER BY revision DESC LIMIT 100`,
      [scope.organisationId,scope.siteId,caseId]);
    const revocationsAvailable=await hasEvShareRevocations(client);
    const shares=await client.query(`SELECT s.id,s.revision,s.recipient_reference,s.created_at,
      ${revocationsAvailable?'v.created_at':'NULL::timestamptz'} AS revoked_at
      FROM public.ev_report_shares s ${revocationsAvailable?`LEFT JOIN public.ev_report_share_revocations v
        ON v.organisation_id=s.organisation_id AND v.site_id=s.site_id AND v.share_id=s.id`:''}
      WHERE s.organisation_id=$1 AND s.site_id=$2 AND s.case_id=$3 ORDER BY s.created_at DESC LIMIT 100`,
      [scope.organisationId,scope.siteId,caseId]);
    const notices=await client.query(`SELECT n.id,n.new_revision,s.revision,s.recipient_reference,a.created_at AS acknowledged_at
      FROM public.ev_report_supersession_notices n JOIN public.ev_report_shares s
        ON s.organisation_id=n.organisation_id AND s.site_id=n.site_id AND s.id=n.share_id
      LEFT JOIN public.ev_report_notice_acknowledgements a ON a.organisation_id=n.organisation_id AND a.site_id=n.site_id AND a.notice_id=n.id
      WHERE n.organisation_id=$1 AND n.site_id=$2 AND n.case_id=$3 ORDER BY n.created_at DESC LIMIT 100`,
      [scope.organisationId,scope.siteId,caseId]);
    await recordSensitiveRead(client,scope,'ev-assessment-read-prepared',revisions.rowCount||0,requestId);
    return {id:c.rows[0].id,workOrderId:c.rows[0].work_order_id,version:c.rows[0].version,
      revisions:revisions.rows.map(row=>({revision:row.revision,state:row.state,actorId:row.actor_id,actorName:row.actor_name,
        createdAt:row.created_at,content:evAssessmentContentSchema.parse(row.content)})),
      insurerDecisions:decisions.rows.map(r=>({id:r.id,issuedRevision:r.issued_revision,decision:r.decision,
        insurerReference:r.insurer_reference,reason:r.reason,createdAt:r.created_at})),
      postRepairReports:postRepair.rows.map(r=>({revision:r.revision,assessmentRevision:r.assessment_revision,
        repairOrderId:r.repair_order_id,createdAt:r.created_at})),
      shares:shares.rows.map(r=>({id:r.id,revision:r.revision,recipientReference:r.recipient_reference,
        createdAt:r.created_at,revokedAt:r.revoked_at})),
      supersessionNotices:notices.rows.map(r=>({id:r.id,previousRevision:r.revision,newRevision:r.new_revision,
        recipientReference:r.recipient_reference,acknowledgedAt:r.acknowledged_at}))};
  });
}

export async function readEvReport(pool:Database,scope:Scope,caseId:string,revision:number,requestId:string) {
  return scoped(pool,scope,async client=>{
    await requireActiveReadMembership(client,scope);
    const result=await client.query(`SELECT a.pdf,a.sha256,a.signature,a.key_id,a.public_key_pem
      FROM public.ev_assessment_artifacts a JOIN public.ev_assessment_revisions r
        ON r.organisation_id=a.organisation_id AND r.site_id=a.site_id AND r.case_id=a.case_id AND r.revision=a.revision
      WHERE a.organisation_id=$1 AND a.site_id=$2 AND a.case_id=$3 AND a.revision=$4 AND r.state='issued'`,
      [scope.organisationId,scope.siteId,caseId,revision]);
    if(!result.rowCount) throw new ApiError(404,'REPORT_NOT_FOUND','The report is unavailable.');
    const row=result.rows[0] as {pdf:Buffer;sha256:string;signature:Buffer;key_id:string;public_key_pem:string};
    verifyStoredEvReport(row);
    await recordSensitiveRead(client,scope,'ev-report-download-prepared',1,requestId);
    return row;
  });
}

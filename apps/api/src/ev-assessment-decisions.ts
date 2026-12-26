import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { type Database, type Scope, scoped, uuid } from './db.js';
import { lockWorkOrderRoot, runStaffCommand } from './commands.js';
import { ApiError } from './errors.js';
import { requireActiveReadMembership, recordSensitiveRead } from './sensitive-read-audit.js';
import { createSignedPostRepairReport } from './ev-report-document.js';

export const insurerDecisionInput=z.object({
  expectedVersion:z.number().int().positive(),issuedRevision:z.number().int().positive(),
  decision:z.enum(['approved','declined','more-information','total-loss']),
  insurerReference:z.string().trim().min(1).max(500),evidenceId:uuid,reason:z.string().trim().min(1).max(1000),
}).strict();
export const postRepairInput=z.object({
  expectedVersion:z.number().int().positive(),assessmentRevision:z.number().int().positive(),
  repairOrderId:uuid,releaseId:uuid,evidenceIds:z.array(uuid).min(1).max(100),
  verificationSummary:z.string().trim().min(1).max(2000),reason:z.string().trim().min(1).max(1000),
}).strict().refine(v=>new Set(v.evidenceIds).size===v.evidenceIds.length);
const result=z.object({id:uuid,version:z.number().int().positive(),revision:z.number().int().positive()});

async function lockCase(client:PoolClient,scope:Scope,id:string) {
  const found=await client.query('SELECT version,work_order_id FROM public.ev_assessment_cases WHERE organisation_id=$1 AND site_id=$2 AND id=$3 FOR UPDATE',
    [scope.organisationId,scope.siteId,id]);
  if(!found.rowCount) throw new ApiError(404,'CASE_NOT_FOUND','The assessment is unavailable.');
  return z.object({version:z.number().int().positive(),work_order_id:uuid}).parse(found.rows[0]);
}
async function requireIssued(client:PoolClient,scope:Scope,caseId:string,revision:number) {
  const found=await client.query(`SELECT max(revision)::int AS revision FROM public.ev_assessment_revisions
    WHERE organisation_id=$1 AND site_id=$2 AND case_id=$3 AND state='issued'`,[scope.organisationId,scope.siteId,caseId]);
  if(found.rows[0]?.revision!==revision) throw new ApiError(409,'ISSUED_REPORT_REQUIRED','Select the latest issued assessment.');
}
async function requireEvidence(client:PoolClient,scope:Scope,orderId:string,ids:string[]) {
  const rows=await client.query(`SELECT l.evidence_id FROM public.work_order_evidence_links l JOIN public.evidence_records e
    ON e.organisation_id=l.organisation_id AND e.site_id=l.site_id AND e.id=l.evidence_id
    WHERE l.organisation_id=$1 AND l.site_id=$2 AND l.work_order_id=$3 AND l.evidence_id=ANY($4::uuid[]) AND e.scan_state='accepted'`,
    [scope.organisationId,scope.siteId,orderId,ids]);
  if(rows.rowCount!==ids.length) throw new ApiError(409,'EVIDENCE_NOT_ACCEPTED','Accepted linked evidence is required.');
}
async function grant(client:PoolClient,capability:string) {
  const r=await client.query('SELECT public.lock_ev_governance_grant($1) AS snapshot',[capability]);
  if(!r.rows[0]?.snapshot) throw new ApiError(403,'EV_GRANT_REQUIRED','Current assessment authority is required.');
  return z.object({id:uuid,grant_revision:z.number().int().positive()}).parse(r.rows[0].snapshot);
}

export async function recordEvInsurerDecision(pool:Database,scope:Scope,key:string,caseId:string,raw:z.input<typeof insurerDecisionInput>) {
  const body=insurerDecisionInput.parse(raw);
  let current:Awaited<ReturnType<typeof lockCase>>;
  let authority:Awaited<ReturnType<typeof grant>>;
  return runStaffCommand(pool,{scope,commandId:key,operation:'ev-assessment.insurer-decision-recorded',targetAggregateId:caseId,
    payload:body,responseSchema:result,lockSerializationRoots:async client=>{current=await lockCase(client,scope,caseId);},
    authorize:async(client,membership)=>{
      if(!membership.canWrite) throw new ApiError(403,'READ_ONLY','Writable membership is required.');
      authority=await grant(client,'ev.assessment.insurer-decision.record');
    },
    apply:async client=>{
      if(current.version!==body.expectedVersion) throw new ApiError(409,'STALE_VERSION','Refresh the assessment.');
      await requireIssued(client,scope,caseId,body.issuedRevision);
      await requireEvidence(client,scope,current.work_order_id,[body.evidenceId]);
      await client.query(`INSERT INTO public.ev_assessment_insurer_decisions
        (id,organisation_id,site_id,case_id,issued_revision,decision,insurer_reference,reason,actor_id,command_id,
         evidence_id,recorder_grant_id,recorder_grant_revision) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [key,scope.organisationId,scope.siteId,caseId,body.issuedRevision,body.decision,body.insurerReference,body.reason,
          scope.actorId,key,body.evidenceId,authority.id,authority.grant_revision]);
      await client.query('UPDATE public.ev_assessment_cases SET version=version+1 WHERE organisation_id=$1 AND site_id=$2 AND id=$3',
        [scope.organisationId,scope.siteId,caseId]);
      return {aggregateId:caseId,aggregateType:'ev-assessment',version:current.version+1,previous:{version:current.version},
        next:{id:key,version:current.version+1,revision:body.issuedRevision,decision:body.decision},reason:body.reason};
    },project:async(_client,m)=>result.parse(m.next),
  });
}

export async function issueEvPostRepairReport(pool:Database,scope:Scope,key:string,caseId:string,raw:z.input<typeof postRepairInput>) {
  const body=postRepairInput.parse(raw);
  let current:Awaited<ReturnType<typeof lockCase>>;
  return runStaffCommand(pool,{scope,commandId:key,operation:'ev-assessment.post-repair-issued',targetAggregateId:caseId,
    payload:body,responseSchema:result,lockSerializationRoots:async client=>{
      current=await lockCase(client,scope,caseId);
      await lockWorkOrderRoot(client,scope,body.repairOrderId);
    },
    authorize:async(client,membership)=>{
      if(!membership.canWrite) throw new ApiError(403,'READ_ONLY','Writable membership is required.');
      const g=await client.query('SELECT public.lock_vehicle_operation_grant($1) AS snapshot',['ev.assessment.issue']);
      if(!g.rows[0]?.snapshot) throw new ApiError(403,'EV_GRANT_REQUIRED','Current assessment authority is required.');
    },
    apply:async client=>{
      if(current.version!==body.expectedVersion) throw new ApiError(409,'STALE_VERSION','Refresh the assessment.');
      await requireIssued(client,scope,caseId,body.assessmentRevision);
      if(body.repairOrderId===current.work_order_id) throw new ApiError(409,'SEPARATE_REPAIR_REQUIRED','Use the linked repair work order.');
      const decision=await client.query(`SELECT id,decision FROM public.ev_assessment_insurer_decisions
        WHERE organisation_id=$1 AND site_id=$2 AND case_id=$3 AND issued_revision=$4 ORDER BY created_at DESC,id DESC LIMIT 1`,
        [scope.organisationId,scope.siteId,caseId,body.assessmentRevision]);
      if(decision.rows[0]?.decision!=='approved') throw new ApiError(409,'INSURER_APPROVAL_REQUIRED','A recorded insurer approval is required.');
      const release=await client.query(`SELECT w.reference,r.id,r.reason,r.released_at,r.released_by,r.inspection_id
        FROM public.vehicle_technical_release_decisions r JOIN public.work_orders w
          ON w.organisation_id=r.organisation_id AND w.site_id=r.site_id AND w.id=r.work_order_id
        JOIN public.work_orders original ON original.organisation_id=w.organisation_id AND original.site_id=w.site_id
          AND original.id=$3 AND original.vehicle_id=w.vehicle_id
        WHERE r.organisation_id=$1 AND r.site_id=$2 AND r.work_order_id=$4 AND r.id=$5
          AND w.service_kind='repair-maintenance' AND w.version=r.work_order_version+1`,
        [scope.organisationId,scope.siteId,current.work_order_id,body.repairOrderId,body.releaseId]);
      if(!release.rowCount) throw new ApiError(409,'CURRENT_RELEASE_REQUIRED','A current release for the same vehicle is required.');
      await requireEvidence(client,scope,body.repairOrderId,body.evidenceIds);
      const next=await client.query('SELECT COALESCE(max(revision),0)::int AS revision FROM public.ev_post_repair_reports WHERE organisation_id=$1 AND site_id=$2 AND case_id=$3',
        [scope.organisationId,scope.siteId,caseId]);
      const revision=Number(next.rows[0].revision)+1, row=release.rows[0];
      const issuedAt=new Date().toISOString();
      const artifact=await createSignedPostRepairReport({caseId,revision,assessmentRevision:body.assessmentRevision,issuedAt,
        workOrderReference:row.reference,releaseId:row.id,releaseReason:row.reason,verificationSummary:body.verificationSummary,
        insurerDecisionId:decision.rows[0].id,
        releasedAt:new Date(row.released_at).toISOString(),releasedBy:row.released_by,reviewedBy:scope.actorId,
        inspectionId:row.inspection_id,evidenceIds:body.evidenceIds});
      await client.query(`INSERT INTO public.ev_post_repair_reports
        (organisation_id,site_id,case_id,revision,assessment_revision,repair_order_id,release_id,issued_by,command_id,
         details,reason,pdf,sha256,signature,key_id,public_key_pem,created_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
        [scope.organisationId,scope.siteId,caseId,revision,body.assessmentRevision,body.repairOrderId,body.releaseId,
          scope.actorId,key,JSON.stringify(body),body.reason,artifact.pdf,artifact.sha256,artifact.signature,artifact.keyId,artifact.publicKeyPem,issuedAt]);
      await client.query('UPDATE public.ev_assessment_cases SET version=version+1 WHERE organisation_id=$1 AND site_id=$2 AND id=$3',
        [scope.organisationId,scope.siteId,caseId]);
      return {aggregateId:caseId,aggregateType:'ev-assessment',version:current.version+1,previous:{version:current.version},
        next:{id:key,version:current.version+1,revision},reason:body.reason};
    },project:async(_client,m)=>result.parse(m.next),
  });
}

export async function readEvPostRepairReport(pool:Database,scope:Scope,caseId:string,revision:number,requestId:string) {
  return scoped(pool,scope,async client=>{
    await requireActiveReadMembership(client,scope);
    const found=await client.query(`SELECT pdf,sha256,signature,key_id,public_key_pem FROM public.ev_post_repair_reports
      WHERE organisation_id=$1 AND site_id=$2 AND case_id=$3 AND revision=$4`,[scope.organisationId,scope.siteId,caseId,revision]);
    if(!found.rowCount) throw new ApiError(404,'REPORT_NOT_FOUND','The report is unavailable.');
    const row=found.rows[0] as {pdf:Buffer;sha256:string;signature:Buffer;key_id:string;public_key_pem:string};
    if(createHash('sha256').update(row.pdf).digest('hex')!==row.sha256) throw new ApiError(503,'REPORT_INTEGRITY_ERROR','The report is unavailable.');
    await recordSensitiveRead(client,scope,'ev-report-download-prepared',1,requestId);
    return row;
  });
}

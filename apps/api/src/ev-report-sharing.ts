import { z } from 'zod';
import type { PoolClient } from 'pg';
import { type Database, type Scope, uuid } from './db.js';
import { runStaffCommand } from './commands.js';
import { ApiError } from './errors.js';
import { verifyTrustedEvReport } from './ev-report-document.js';

// The bridge can run before migration 398. Only the exact reviewed ledgers are
// accepted by the production preflight, and revocation remains unavailable until applied.
export async function hasEvShareRevocations(client:PoolClient):Promise<boolean> {
  const result=await client.query("SELECT to_regclass('public.ev_report_share_revocations') IS NOT NULL AS present");
  return result.rows[0]?.present===true;
}

export const evShareInput=z.object({expectedVersion:z.number().int().positive(),revision:z.number().int().positive(),
  recipientReference:z.string().trim().min(1).max(500),evidenceId:uuid,reason:z.string().trim().min(1).max(1000)}).strict();
export const evShareRevocationInput=z.object({expectedVersion:z.number().int().positive(),shareId:uuid,
  evidenceId:uuid,reason:z.string().trim().min(1).max(1000)}).strict();
export const evNoticeAckInput=z.object({expectedVersion:z.number().int().positive(),noticeId:uuid,
  evidenceId:uuid,reason:z.string().trim().min(1).max(1000)}).strict();
const response=z.object({id:uuid,version:z.number().int().positive()});
export async function recordEvSharing(pool:Database,scope:Scope,key:string,caseId:string,
  raw:z.input<typeof evShareInput>|z.input<typeof evNoticeAckInput>|z.input<typeof evShareRevocationInput>,action:'share'|'ack'|'revoke') {
  const body=action==='share'?evShareInput.parse(raw):action==='revoke'?evShareRevocationInput.parse(raw):evNoticeAckInput.parse(raw);
  let current:{version:number;work_order_id:string};
  async function checkEvidence(client:PoolClient,id:string) {
    const found=await client.query(`SELECT 1 FROM public.work_order_evidence_links l JOIN public.evidence_records e
      ON e.organisation_id=l.organisation_id AND e.site_id=l.site_id AND e.id=l.evidence_id
      WHERE l.organisation_id=$1 AND l.site_id=$2 AND l.work_order_id=$3 AND l.evidence_id=$4 AND e.scan_state='accepted'`,
      [scope.organisationId,scope.siteId,current.work_order_id,id]);
    if(!found.rowCount) throw new ApiError(409,'EVIDENCE_NOT_ACCEPTED','Accepted case evidence is required.');
  }
  return runStaffCommand(pool,{scope,commandId:key,operation:action==='share'?'ev-assessment.share-recorded':action==='revoke'?'ev-assessment.share-revoked':'ev-assessment.notice-acknowledged',
    targetAggregateId:caseId,payload:body,responseSchema:response,
    lockSerializationRoots:async client=>{
      const found=await client.query('SELECT version,work_order_id FROM public.ev_assessment_cases WHERE organisation_id=$1 AND site_id=$2 AND id=$3 FOR UPDATE',
        [scope.organisationId,scope.siteId,caseId]);
      if(!found.rowCount) throw new ApiError(404,'CASE_NOT_FOUND','The assessment is unavailable.');
      current=found.rows[0];
    },
    authorize:async(client,membership)=>{
      if(!membership.canWrite) throw new ApiError(403,'READ_ONLY','Writable membership is required.');
      const g=await client.query("SELECT public.lock_ev_governance_grant('ev.assessment.share') AS snapshot");
      if(!g.rows[0]?.snapshot) throw new ApiError(403,'EV_GRANT_REQUIRED','Current sharing authority is required.');
    },
    apply:async client=>{
      if(current.version!==body.expectedVersion) throw new ApiError(409,'STALE_VERSION','Refresh the assessment.');
      await checkEvidence(client,body.evidenceId);
      if('revision' in body) {
        const issued=await client.query(`SELECT max(revision)::int AS revision FROM public.ev_assessment_revisions
          WHERE organisation_id=$1 AND site_id=$2 AND case_id=$3 AND state='issued'`,[scope.organisationId,scope.siteId,caseId]);
        if(issued.rows[0]?.revision!==body.revision) throw new ApiError(409,'STALE_REPORT','Only the latest issued report may be shared.');
        const artifact=await client.query(`SELECT pdf,sha256,signature,key_id,public_key_pem FROM public.ev_assessment_artifacts
          WHERE organisation_id=$1 AND site_id=$2 AND case_id=$3 AND revision=$4`,
          [scope.organisationId,scope.siteId,caseId,body.revision]);
        if(!artifact.rowCount) throw new ApiError(409,'REPORT_NOT_FOUND','The issued report is unavailable.');
        verifyTrustedEvReport(artifact.rows[0]);
        await client.query(`INSERT INTO public.ev_report_shares(id,organisation_id,site_id,case_id,revision,recipient_reference,evidence_id,shared_by,command_id)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$1)`,[key,scope.organisationId,scope.siteId,caseId,body.revision,body.recipientReference,body.evidenceId,scope.actorId]);
      } else if('shareId' in body) {
        if(!await hasEvShareRevocations(client)) throw new ApiError(503,'REVOCATION_UNAVAILABLE','Share revocation is not available yet.');
        const share=await client.query('SELECT 1 FROM public.ev_report_shares WHERE organisation_id=$1 AND site_id=$2 AND case_id=$3 AND id=$4',
          [scope.organisationId,scope.siteId,caseId,body.shareId]);
        if(!share.rowCount) throw new ApiError(404,'SHARE_NOT_FOUND','The share is unavailable.');
        const prior=await client.query('SELECT 1 FROM public.ev_report_share_revocations WHERE organisation_id=$1 AND site_id=$2 AND share_id=$3',
          [scope.organisationId,scope.siteId,body.shareId]);
        if(prior.rowCount) throw new ApiError(409,'SHARE_REVOKED','This share has already been revoked.');
        await client.query(`INSERT INTO public.ev_report_share_revocations
          (organisation_id,site_id,case_id,share_id,evidence_id,revoked_by,command_id,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
          [scope.organisationId,scope.siteId,caseId,body.shareId,body.evidenceId,scope.actorId,key,body.reason]);
      } else {
        const notice=await client.query(`SELECT 1 FROM public.ev_report_supersession_notices WHERE organisation_id=$1 AND site_id=$2 AND case_id=$3 AND id=$4`,
          [scope.organisationId,scope.siteId,caseId,body.noticeId]);
        if(!notice.rowCount) throw new ApiError(404,'NOTICE_NOT_FOUND','The notice is unavailable.');
        const prior=await client.query('SELECT 1 FROM public.ev_report_notice_acknowledgements WHERE organisation_id=$1 AND site_id=$2 AND notice_id=$3',
          [scope.organisationId,scope.siteId,body.noticeId]);
        if(prior.rowCount) throw new ApiError(409,'NOTICE_ACKNOWLEDGED','This notice is already acknowledged.');
        await client.query(`INSERT INTO public.ev_report_notice_acknowledgements(organisation_id,site_id,notice_id,actor_id,evidence_id,command_id)
          VALUES($1,$2,$3,$4,$5,$6)`,[scope.organisationId,scope.siteId,body.noticeId,scope.actorId,body.evidenceId,key]);
      }
      await client.query('UPDATE public.ev_assessment_cases SET version=version+1 WHERE organisation_id=$1 AND site_id=$2 AND id=$3',
        [scope.organisationId,scope.siteId,caseId]);
      return {aggregateId:caseId,aggregateType:'ev-assessment',version:current.version+1,previous:{version:current.version},
        next:{id:key,version:current.version+1},reason:body.reason};
    },project:async(_client,m)=>response.parse(m.next),
  });
}

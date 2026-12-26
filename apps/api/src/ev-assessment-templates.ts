import type { PoolClient } from 'pg';
import { z } from 'zod';
import { type Database, type Scope, scoped, uuid } from './db.js';
import { lockAdvisoryRoots, runStaffCommand } from './commands.js';
import { ApiError } from './errors.js';
import { requireActiveReadMembership, recordSensitiveRead } from './sensitive-read-audit.js';
import type { EvAssessmentContent } from './ev-assessment.js';

const category=z.enum(['BEV','HEV','PHEV','EREV']);
const group=z.enum(['initial-safety','battery-hv','powertrain-electronics','mechanical-body','other']);
export const evTemplateContent=z.object({
  name:z.string().trim().min(1).max(160),categories:z.array(category).min(1).max(4),
  checks:z.array(z.object({code:z.string().trim().min(1).max(160),group,required:z.boolean(),
    evidenceRequired:z.boolean(),allowNotApplicable:z.boolean()}).strict()).min(1).max(200),
}).strict().superRefine((v,ctx)=>{
  if(new Set(v.checks.map(c=>c.code)).size!==v.checks.length || new Set(v.categories).size!==v.categories.length)
    ctx.addIssue({code:'custom',message:'Template categories and check codes must be unique.'});
});
export const evTemplateDraft=z.object({templateKey:z.string().regex(/^[A-Z0-9][A-Z0-9._-]{1,79}$/),
  content:evTemplateContent,reason:z.string().trim().min(1).max(1000)}).strict();
export const evTemplateApproval=z.object({effectiveFrom:z.iso.datetime({offset:true}),
  reason:z.string().trim().min(1).max(1000)}).strict();
const result=z.object({id:uuid,revision:z.number().int().positive(),state:z.enum(['draft','approved'])});

async function templateGrant(client:PoolClient,capability:string) {
  const grant=await client.query('SELECT public.lock_ev_governance_grant($1) AS snapshot',[capability]);
  if(!grant.rows[0]?.snapshot) throw new ApiError(403,'TEMPLATE_GRANT_REQUIRED','Current template authority is required.');
  return z.object({id:uuid,grant_revision:z.number().int().positive()}).parse(grant.rows[0].snapshot);
}
export async function createEvTemplate(pool:Database,scope:Scope,key:string,raw:z.input<typeof evTemplateDraft>) {
  const body=evTemplateDraft.parse(raw),id=uuid.parse(key);
  return runStaffCommand(pool,{
    scope,commandId:key,operation:'ev-assessment.template-drafted',targetAggregateId:id,payload:body,responseSchema:result,
    lockSerializationRoots:client=>lockAdvisoryRoots(client,[`ev-template:${scope.organisationId}:${scope.siteId}:${body.templateKey}`]),
    authorize:async(client,membership)=>{
      if(!membership.canWrite) throw new ApiError(403,'READ_ONLY','Writable membership is required.');
      await templateGrant(client,'ev.assessment.template.manage');
    },
    apply:async client=>{
      const row=await client.query('SELECT COALESCE(max(revision),0)::int AS revision FROM public.ev_assessment_template_revisions WHERE organisation_id=$1 AND site_id=$2 AND template_key=$3',
        [scope.organisationId,scope.siteId,body.templateKey]);
      const revision=Number(row.rows[0].revision)+1;
      await client.query("INSERT INTO public.aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'ev-assessment-template')",
        [id,scope.organisationId,scope.siteId]);
      await client.query(`INSERT INTO public.ev_assessment_template_revisions(id,organisation_id,site_id,template_key,revision,content,created_by)
        VALUES($1,$2,$3,$4,$5,$6,$7)`,[id,scope.organisationId,scope.siteId,body.templateKey,revision,JSON.stringify(body.content),scope.actorId]);
      return {aggregateId:id,aggregateType:'ev-assessment-template',version:1,previous:{},
        next:{id,revision,state:'draft' as const},reason:body.reason};
    },
    project:async(_client,mutation)=>result.parse(mutation.next),
  });
}
export async function approveEvTemplate(pool:Database,scope:Scope,key:string,id:string,raw:z.input<typeof evTemplateApproval>) {
  const body=evTemplateApproval.parse(raw);
  let row:{revision:number;created_by:string};
  let grant:{id:string;grant_revision:number};
  return runStaffCommand(pool,{
    scope,commandId:key,operation:'ev-assessment.template-approved',targetAggregateId:id,payload:body,responseSchema:result,
    lockSerializationRoots:async client=>{
      const found=await client.query('SELECT revision,created_by FROM public.ev_assessment_template_revisions WHERE organisation_id=$1 AND site_id=$2 AND id=$3',
        [scope.organisationId,scope.siteId,id]);
      if(!found.rowCount) throw new ApiError(404,'TEMPLATE_NOT_FOUND','The template is unavailable.');
      row=z.object({revision:z.number().int().positive(),created_by:uuid}).parse(found.rows[0]);
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['ev-template-approval:'+id]);
    },
    authorize:async(client,membership)=>{
      if(!membership.canWrite) throw new ApiError(403,'READ_ONLY','Writable membership is required.');
      grant=await templateGrant(client,'ev.assessment.template.approve');
    },
    apply:async client=>{
      if(row.created_by===scope.actorId) throw new ApiError(409,'INDEPENDENT_APPROVAL_REQUIRED','A different manager must approve the template.');
      if(Date.parse(body.effectiveFrom)<Date.now()-60000) throw new ApiError(409,'EFFECTIVE_DATE_INVALID','Choose a current or future effective date.');
      const prior=await client.query('SELECT 1 FROM public.ev_assessment_template_approvals WHERE organisation_id=$1 AND site_id=$2 AND template_revision_id=$3',
        [scope.organisationId,scope.siteId,id]);
      if(prior.rowCount) throw new ApiError(409,'TEMPLATE_ALREADY_APPROVED','This revision is already approved.');
      await client.query(`INSERT INTO public.ev_assessment_template_approvals
        (organisation_id,site_id,template_revision_id,approved_by,grant_id,grant_revision,effective_from,reason)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[scope.organisationId,scope.siteId,id,scope.actorId,grant.id,grant.grant_revision,body.effectiveFrom,body.reason]);
      return {aggregateId:id,aggregateType:'ev-assessment-template',version:2,previous:{state:'draft'},
        next:{id,revision:row.revision,state:'approved' as const},reason:body.reason};
    },
    project:async(_client,mutation)=>result.parse(mutation.next),
  });
}
export async function listEvTemplates(pool:Database,scope:Scope,requestId:string) {
  return scoped(pool,scope,async client=>{
    await requireActiveReadMembership(client,scope);
    const rows=await client.query(`SELECT t.id,t.template_key,t.revision,t.content,t.created_by,a.approved_by,a.effective_from
      FROM public.ev_assessment_template_revisions t LEFT JOIN public.ev_assessment_template_approvals a
      ON a.organisation_id=t.organisation_id AND a.site_id=t.site_id AND a.template_revision_id=t.id
      WHERE t.organisation_id=$1 AND t.site_id=$2 ORDER BY t.template_key,t.revision DESC LIMIT 100`,
      [scope.organisationId,scope.siteId]);
    await recordSensitiveRead(client,scope,'ev-assessment-read-prepared',rows.rowCount||0,requestId);
    return rows.rows.map(r=>({id:r.id,templateKey:r.template_key,revision:r.revision,content:evTemplateContent.parse(r.content),
      createdBy:r.created_by,approvedBy:r.approved_by,effectiveFrom:r.effective_from}));
  });
}

export async function validateEvReportTemplate(client:PoolClient,scope:Scope,workOrderId:string,content:EvAssessmentContent) {
  const rows=await client.query(`SELECT t.content,t.template_key FROM public.ev_assessment_template_revisions t
    JOIN public.ev_assessment_template_approvals a ON a.organisation_id=t.organisation_id AND a.site_id=t.site_id AND a.template_revision_id=t.id
    WHERE t.organisation_id=$1 AND t.site_id=$2 AND t.id=$3 AND a.effective_from<=clock_timestamp()
      AND NOT EXISTS(SELECT 1 FROM public.ev_assessment_template_revisions n JOIN public.ev_assessment_template_approvals na
        ON na.organisation_id=n.organisation_id AND na.site_id=n.site_id AND na.template_revision_id=n.id
        WHERE n.organisation_id=t.organisation_id AND n.site_id=t.site_id AND n.template_key=t.template_key
          AND n.revision>t.revision AND na.effective_from<=clock_timestamp())`,
    [scope.organisationId,scope.siteId,content.templateRevisionId]);
  if(!rows.rowCount) throw new ApiError(409,'APPROVED_TEMPLATE_REQUIRED','Select the current approved assessment template.');
  const template=evTemplateContent.parse(rows.rows[0].content);
  if(!template.categories.includes(content.vehicleCategory)) throw new ApiError(409,'TEMPLATE_CATEGORY_MISMATCH','The template does not cover this vehicle.');
  const checks=new Map(content.checks.map(c=>[c.code,c]));
  if(template.checks.some(c=>c.required&&!checks.has(c.code))) throw new ApiError(409,'TEMPLATE_CHECKS_MISSING','Required checks are missing.');
  for(const check of content.checks){
    const rule=template.checks.find(c=>c.code===check.code&&c.group===check.group);
    if(!rule || (check.result==='not-applicable'&&!rule.allowNotApplicable) ||
       (rule.evidenceRequired&&check.result!=='not-applicable'&&!check.evidenceIds.length))
      throw new ApiError(409,'TEMPLATE_CHECK_INVALID','A check does not meet the approved template.');
  }
  const ids=[...new Set([...content.checks.flatMap(c=>c.evidenceIds),...(content.reportDetails?.componentDispositions.flatMap(c=>c.evidenceIds)??[])])];
  if(ids.length){
    const evidence=await client.query(`SELECT l.evidence_id FROM public.work_order_evidence_links l JOIN public.evidence_records e
      ON e.organisation_id=l.organisation_id AND e.site_id=l.site_id AND e.id=l.evidence_id
      WHERE l.organisation_id=$1 AND l.site_id=$2 AND l.work_order_id=$3 AND l.evidence_id=ANY($4::uuid[]) AND e.scan_state='accepted'`,
      [scope.organisationId,scope.siteId,workOrderId,ids]);
    if(evidence.rowCount!==ids.length) throw new ApiError(409,'EVIDENCE_NOT_ACCEPTED','Evidence must be accepted and linked to this work order.');
  }
}

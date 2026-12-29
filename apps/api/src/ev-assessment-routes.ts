import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type Database, uuid } from './db.js';
import { authorisedScope } from './identity.js';
import { createEvAssessment, createEvAssessmentSchema, readEvAssessment, readEvReport } from './ev-assessment-case.js';
import { issueEvReport, issueEvReportSchema, saveEvReportDraft, saveEvReportDraftSchema } from './ev-report-issue.js';
import { approveEvTemplate, createEvTemplate, evTemplateApproval, evTemplateDraft, listEvTemplates } from './ev-assessment-templates.js';
import { insurerDecisionInput, issueEvPostRepairReport, postRepairInput, readEvPostRepairReport, recordEvInsurerDecision } from './ev-assessment-decisions.js';
import { evNoticeAckInput, evShareInput, evShareRevocationInput, recordEvSharing } from './ev-report-sharing.js';

const caseParams=z.object({siteId:uuid,caseId:uuid});
const reportParams=caseParams.extend({revision:z.coerce.number().int().positive()});
export function registerEvAssessmentRoutes(app:FastifyInstance,pool:Database) {
  app.get('/api/v1/sites/:siteId/ev-assessment-templates',async request=>{
    const {siteId}=z.object({siteId:uuid}).parse(request.params);
    return listEvTemplates(pool,await authorisedScope(pool,request,siteId,false),randomUUID());
  });
  app.post('/api/v1/sites/:siteId/ev-assessment-templates',async(request,reply)=>{
    const {siteId}=z.object({siteId:uuid}).parse(request.params);
    return reply.code(201).send(await createEvTemplate(pool,await authorisedScope(pool,request,siteId,true),
      uuid.parse(request.headers['idempotency-key']),evTemplateDraft.parse(request.body)));
  });
  app.post('/api/v1/sites/:siteId/ev-assessment-templates/:templateId/approval',async request=>{
    const {siteId,templateId}=z.object({siteId:uuid,templateId:uuid}).parse(request.params);
    return approveEvTemplate(pool,await authorisedScope(pool,request,siteId,true),
      uuid.parse(request.headers['idempotency-key']),templateId,evTemplateApproval.parse(request.body));
  });
  app.post('/api/v1/sites/:siteId/work-orders/:orderId/ev-assessments',async(request,reply)=>{
    const {siteId,orderId}=z.object({siteId:uuid,orderId:uuid}).parse(request.params);
    return reply.code(201).send(await createEvAssessment(pool,await authorisedScope(pool,request,siteId,true),
      uuid.parse(request.headers['idempotency-key']),orderId,createEvAssessmentSchema.parse(request.body)));
  });
  app.get('/api/v1/sites/:siteId/ev-assessments/:caseId',async request=>{
    const {siteId,caseId}=caseParams.parse(request.params);
    return readEvAssessment(pool,await authorisedScope(pool,request,siteId,false),caseId,randomUUID());
  });
  app.post('/api/v1/sites/:siteId/ev-assessments/:caseId/drafts',async(request,reply)=>{
    const {siteId,caseId}=caseParams.parse(request.params);
    return reply.code(201).send(await saveEvReportDraft(pool,await authorisedScope(pool,request,siteId,true),
      uuid.parse(request.headers['idempotency-key']),caseId,saveEvReportDraftSchema.parse(request.body)));
  });
  app.post('/api/v1/sites/:siteId/ev-assessments/:caseId/issues',async(request,reply)=>{
    const {siteId,caseId}=caseParams.parse(request.params);
    return reply.code(201).send(await issueEvReport(pool,await authorisedScope(pool,request,siteId,true),
      uuid.parse(request.headers['idempotency-key']),caseId,issueEvReportSchema.parse(request.body)));
  });
  app.post('/api/v1/sites/:siteId/ev-assessments/:caseId/insurer-decisions',async(request,reply)=>{
    const {siteId,caseId}=caseParams.parse(request.params);
    return reply.code(201).send(await recordEvInsurerDecision(pool,await authorisedScope(pool,request,siteId,true),
      uuid.parse(request.headers['idempotency-key']),caseId,insurerDecisionInput.parse(request.body)));
  });
  app.post('/api/v1/sites/:siteId/ev-assessments/:caseId/shares',async(request,reply)=>{
    const {siteId,caseId}=caseParams.parse(request.params);
    return reply.code(201).send(await recordEvSharing(pool,await authorisedScope(pool,request,siteId,true),
      uuid.parse(request.headers['idempotency-key']),caseId,evShareInput.parse(request.body),'share'));
  });
  app.post('/api/v1/sites/:siteId/ev-assessments/:caseId/share-revocations',async(request,reply)=>{
    const {siteId,caseId}=caseParams.parse(request.params);
    return reply.code(201).send(await recordEvSharing(pool,await authorisedScope(pool,request,siteId,true),
      uuid.parse(request.headers['idempotency-key']),caseId,evShareRevocationInput.parse(request.body),'revoke'));
  });
  app.post('/api/v1/sites/:siteId/ev-assessments/:caseId/notice-acknowledgements',async(request,reply)=>{
    const {siteId,caseId}=caseParams.parse(request.params);
    return reply.code(201).send(await recordEvSharing(pool,await authorisedScope(pool,request,siteId,true),
      uuid.parse(request.headers['idempotency-key']),caseId,evNoticeAckInput.parse(request.body),'ack'));
  });
  app.post('/api/v1/sites/:siteId/ev-assessments/:caseId/post-repair-reports',async(request,reply)=>{
    const {siteId,caseId}=caseParams.parse(request.params);
    return reply.code(201).send(await issueEvPostRepairReport(pool,await authorisedScope(pool,request,siteId,true),
      uuid.parse(request.headers['idempotency-key']),caseId,postRepairInput.parse(request.body)));
  });
  app.get('/api/v1/sites/:siteId/ev-assessments/:caseId/post-repair-reports/:revision.pdf',async(request,reply)=>{
    const {siteId,caseId,revision}=reportParams.parse(request.params);
    const report=await readEvPostRepairReport(pool,await authorisedScope(pool,request,siteId,false),caseId,revision,randomUUID());
    return reply.header('Cache-Control','private, no-store').header('X-Content-Type-Options','nosniff')
      .header('Content-Disposition','attachment; filename="RG-EV-post-repair-'+caseId+'-r'+revision+'.pdf"')
      .type('application/pdf').send(report.pdf);
  });
  app.get('/api/v1/sites/:siteId/ev-assessments/:caseId/post-repair-reports/:revision/signature',async(request,reply)=>{
    const {siteId,caseId,revision}=reportParams.parse(request.params);
    const report=await readEvPostRepairReport(pool,await authorisedScope(pool,request,siteId,false),caseId,revision,randomUUID());
    return reply.header('Cache-Control','private, no-store').send({algorithm:'Ed25519',sha256:report.sha256,
      signature:report.signature.toString('base64'),keyId:report.key_id,publicKeyPem:report.public_key_pem});
  });
  app.get('/api/v1/sites/:siteId/ev-assessments/:caseId/reports/:revision.pdf',async(request,reply)=>{
    const {siteId,caseId,revision}=reportParams.parse(request.params);
    const report=await readEvReport(pool,await authorisedScope(pool,request,siteId,false),caseId,revision,randomUUID());
    return reply.header('Cache-Control','private, no-store').header('X-Content-Type-Options','nosniff')
      .header('Content-Disposition','attachment; filename="RG-EV-'+caseId+'-r'+revision+'.pdf"')
      .type('application/pdf').send(report.pdf);
  });
  app.get('/api/v1/sites/:siteId/ev-assessments/:caseId/reports/:revision/signature',async(request,reply)=>{
    const {siteId,caseId,revision}=reportParams.parse(request.params);
    const report=await readEvReport(pool,await authorisedScope(pool,request,siteId,false),caseId,revision,randomUUID());
    return reply.header('Cache-Control','private, no-store').send({algorithm:'Ed25519',sha256:report.sha256,
      signature:report.signature.toString('base64'),keyId:report.key_id,publicKeyPem:report.public_key_pem});
  });
}

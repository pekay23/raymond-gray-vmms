import {readEnquiryReport} from './enquiry-report.js';
import type {FastifyInstance} from 'fastify';
import {z} from 'zod';
import type {Config} from './config.js';
import {type Database,uuid} from './db.js';
import {authorisedScope,requireCsrf} from './identity.js';
import {openEnquiry,readEnquiries,updateEnquiry} from './enquiries.js';
import {ApiError} from './errors.js';

// The provider namespace belongs only to trusted ingestion adapters.
function staffInput(raw:unknown) {
  if(raw&&typeof raw==='object'&&'providerEventId' in raw) throw new ApiError(400,'PROVIDER_EVENT_FORBIDDEN','Provider events must come from a verified integration.');
  return raw;
}

export function registerEnquiryRoutes(app:FastifyInstance,pool:Database,config:Config) {
  const base='/api/v1/sites/:siteId/enquiries';
  const site=z.object({siteId:uuid});
  const item=site.extend({id:uuid});
  app.get(base+'/report',async(request,reply)=>{
    const {siteId}=site.parse(request.params);
    reply.header('Cache-Control','no-store');
    return readEnquiryReport(pool,await authorisedScope(pool,request,siteId),request.id,request.query);
  });
  for(const path of ['','/assignees','/:id']) {
    app.get(base+path,async(request,reply)=>{
      const {siteId}=site.parse(request.params);
      const view=path==='/:id'?item.parse(request.params).id:path==='/assignees'?'assignees':'queue';
      reply.header('Cache-Control','no-store');
      return readEnquiries(pool,await authorisedScope(pool,request,siteId),request.id,request.query,view);
    });
  }
  app.post(base,async(request,reply)=>{
    requireCsrf(request,config);
    const {siteId}=site.parse(request.params);
    reply.header('Cache-Control','no-store');
    return openEnquiry(pool,await authorisedScope(pool,request,siteId,true),uuid.parse(request.headers['idempotency-key']),staffInput(request.body));
  });
  for(const action of ['contacts','claim','assign','close','reopen','link','promote'] as const) {
    app.post(base+'/:id/'+action,async(request,reply)=>{
      requireCsrf(request,config);
      const {siteId,id}=item.parse(request.params);
      reply.header('Cache-Control','no-store');
      return updateEnquiry(pool,await authorisedScope(pool,request,siteId,true),uuid.parse(request.headers['idempotency-key']),id,action,staffInput(request.body));
    });
  }
}

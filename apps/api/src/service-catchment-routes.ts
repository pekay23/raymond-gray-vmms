import { createLocationProvider,type LocationProviderConfig } from './catchment-location-provider.js';
import { lookupCatchmentLocation } from './service-catchment.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authorisedScope } from './identity.js';
import { type Database,uuid } from './db.js';
import { bindCatchmentInsurer,saveCatchmentDraft,proposeCatchment,decideCatchment,quoteCatchment,approveCatchment,reviewCatchmentSafety,dispatchCatchment,
  proposeCatchmentActual,approveCatchmentActual,completeCatchment,grantCatchmentInsurer,revokeCatchmentInsurer,
  submitCatchmentReferral,readCatchmentV2Review,reviewCatchmentV2Revision,readCatchment,recordCatchmentProgress,listCatchmentPolicies,recordCatchmentAccount,recordCatchmentMembership,revokeCatchmentMembership,recordCatchmentLocationReview,approveCatchmentRoute } from './service-catchment.js';

export function registerCatchmentRoutes(app:FastifyInstance,db:Database,config:LocationProviderConfig){
  const base='/api/v1/sites/:siteId/service-catchment';
  const provider=createLocationProvider(config);
  const params=z.object({siteId:uuid,id:uuid.optional()});
  app.get(`${base}/v2-requests/:id`,async(request,reply)=>{
    const {siteId,id}=z.object({siteId:uuid,id:uuid}).parse(request.params);
    return reply.header('Cache-Control','no-store').send(await readCatchmentV2Review(db,await authorisedScope(db,request,siteId,false),id,request.id));
  });
  app.get(`${base}/policies`,async(request,reply)=>{
    const {siteId}=params.parse(request.params);
    return reply.header('Cache-Control','no-store').send(await listCatchmentPolicies(db,await authorisedScope(db,request,siteId,false),request.id));
  });
  const commands=[
    ['policies',proposeCatchment],['policy-drafts',saveCatchmentDraft],['quotes',(db:Database,s:import('./db.js').Scope,key:string,raw:unknown)=>quoteCatchment(db,s,key,raw,provider)],['insurer-access',grantCatchmentInsurer],
    ['referrals',submitCatchmentReferral],['manual-routes',approveCatchmentRoute],['location-reviews',recordCatchmentLocationReview],['accounts',recordCatchmentAccount],['memberships',recordCatchmentMembership],
  ] as const;
  for(const [path,command] of commands) app.post(`${base}/${path}`,async(request,reply)=>{
    const {siteId}=params.parse(request.params);
    return reply.code(201).send(await command(db,await authorisedScope(db,request,siteId,true),
      uuid.parse(request.headers['idempotency-key']),request.body));
  });
  app.post(`${base}/locations/geocode`,async(request,reply)=>{
    const {siteId}=params.parse(request.params);
    return reply.header('Cache-Control','no-store').send(await lookupCatchmentLocation(db,await authorisedScope(db,request,siteId,false),provider,request.body));
  });
  const transitions=[
    ['requests/:id/insurer-payer',bindCatchmentInsurer],['v2-requests/:id/review',reviewCatchmentV2Revision],['policies/:id/decision',decideCatchment],['cases/:id/insurer-approval',(db:Database,s:import('./db.js').Scope,key:string,id:string,raw:unknown)=>approveCatchment(db,s,key,id,raw,true)],['cases/:id/payer-approval',approveCatchment],
    ['cases/:id/safety-review',reviewCatchmentSafety],['cases/:id/dispatch',dispatchCatchment],
    ['accounts/:id/revoke',(db:Database,s:import('./db.js').Scope,key:string,id:string,raw:unknown)=>revokeCatchmentMembership(db,s,key,id,raw,true)],
    ['memberships/:id/revoke',(db:Database,s:import('./db.js').Scope,key:string,id:string,raw:unknown)=>revokeCatchmentMembership(db,s,key,id,raw,false)],
    ['cases/:id/progress',recordCatchmentProgress],['cases/:id/actuals',proposeCatchmentActual],['cases/:id/actuals-approval',approveCatchmentActual],
    ['cases/:id/complete',completeCatchment],['insurer-access/:id/revoke',revokeCatchmentInsurer],
  ] as const;
  for(const [path,command] of transitions) app.post(`${base}/${path}`,async(request,reply)=>{
    const {siteId,id}=z.object({siteId:uuid,id:uuid}).parse(request.params);
    return reply.code(201).send(await command(db,await authorisedScope(db,request,siteId,true),
      uuid.parse(request.headers['idempotency-key']),id,request.body));
  });
  for(const [path,insurer] of [['requests',false],['insurer-requests',true]] as const)
    app.get(`${base}/${path}/:id`,async(request,reply)=>{
      const {siteId,id}=z.object({siteId:uuid,id:uuid}).parse(request.params);
      return reply.header('Cache-Control','no-store').send(await readCatchment(db,await authorisedScope(db,request,siteId,false),id,request.id,true===insurer));
    });
}

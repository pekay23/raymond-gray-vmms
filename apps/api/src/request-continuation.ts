import {createHash,randomBytes,randomUUID} from 'node:crypto';
import type {FastifyInstance} from 'fastify';
import {z} from 'zod';
import {consumeAttempt} from './attempt-limiter.js';
import {runStaffCommand} from './commands.js';
import type {Config} from './config.js';
import {type Database,uuid} from './db.js';
import {ApiError} from './errors.js';
import {authorisedScope,requireCsrf} from './identity.js';
import {ownerSessionHash} from './owner-identity.js';
import {requestAccess} from './service-requests.js';

const digest=(token:string)=>createHash('sha256').update(token).digest('hex');
const issue=z.object({expectedVersion:z.number().int().positive(),ownerAccountId:uuid,vehicleId:uuid,
  evidenceId:uuid,customerSummary:z.string().trim().min(1).max(1000)}).strict();
const receipt=z.object({id:uuid,version:z.number().int(),expiresAt:z.iso.datetime()});
const unavailable=()=>new ApiError(404,'LINK_UNAVAILABLE','Contact the service centre for a new link.');

export function registerContinuationRoutes(app:FastifyInstance,pool:Database,config:Config){
  app.post('/api/v1/sites/:siteId/service-requests/:id/continuations',async(req,reply)=>{
    reply.header('Cache-Control','no-store');
    requireCsrf(req,config);
    const {siteId,id}=z.object({siteId:uuid,id:uuid}).parse(req.params);
    const scope=await authorisedScope(pool,req,siteId,true);
    const body=issue.parse(req.body),token=randomBytes(32).toString('base64url');
    const args=[scope.organisationId,siteId,id];
    let fresh=false;
    const result=await runStaffCommand(pool,{scope,commandId:uuid.parse(req.headers['idempotency-key']),
      operation:'service-request.continuation-issued',targetAggregateId:id,payload:body,responseSchema:receipt,
      lockSerializationRoots:async c=>{
        if(!await requestAccess(c,scope))throw new ApiError(403,'ROLE_REQUIRED','Request access required.');
        await c.query('SELECT id FROM service_requests WHERE organisation_id=$1 AND site_id=$2 AND id=$3 FOR UPDATE',args);
      },
      authorize:async(c,m)=>{
        if(!m.canWrite||!(await c.query('SELECT public.lock_vehicle_owner_access_authority($1,$2) AS ok',[scope.actorId,siteId])).rows[0]?.ok)
          throw new ApiError(403,'OWNER_ACCESS_APPROVER_REQUIRED','Owner access approval is required.');
      },
      beforeApply:()=>consumeAttempt(pool,config,'continuation-issue:'+scope.actorId,30,3600),
      apply:async c=>{
        const record=(await c.query('SELECT version,status,work_order_id FROM service_requests WHERE organisation_id=$1 AND site_id=$2 AND id=$3',args)).rows[0];
        if(!record||record.version!==body.expectedVersion||record.status!=='converted')
          throw new ApiError(409,'REQUEST_CHANGED','Refresh the linked request before issuing a link.');
        const vehicle=await c.query(`SELECT w.vehicle_id FROM work_orders w JOIN service_requests r
          ON (r.organisation_id,r.site_id,r.work_order_id)=(w.organisation_id,w.site_id,w.id)
          WHERE r.organisation_id=$1 AND r.site_id=$2 AND r.id=$3 FOR SHARE OF w`,args);
        if(vehicle.rows[0]?.vehicle_id!==body.vehicleId)throw new ApiError(409,'VEHICLE_MISMATCH','Select the vehicle on the linked work order.');
        const allowed=await c.query(`SELECT public.lock_active_vehicle_owner_account($1)
          AND public.lock_current_vehicle_owner_relationship($1,$2)
          AND public.lock_accepted_owner_evidence($3,$2) AS ok`,[body.ownerAccountId,siteId,body.evidenceId]);
        if(!allowed.rows[0]?.ok)throw new ApiError(422,'OWNER_PROOF_REQUIRED','Verify the account, relationship and accepted evidence.');
        const version=body.expectedVersion+1,linkId=randomUUID();
        await c.query('UPDATE service_requests SET version=$4 WHERE organisation_id=$1 AND site_id=$2 AND id=$3',[...args,version]);
        const row=await c.query(`INSERT INTO request_continuations
          (organisation_id,site_id,request_id,request_version,id,owner_account_id,vehicle_id,evidence_id,issued_by,token_digest,customer_summary,expires_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,clock_timestamp()+interval '15 minutes') RETURNING expires_at`,
          [...args,version,linkId,body.ownerAccountId,body.vehicleId,body.evidenceId,scope.actorId,digest(token),body.customerSummary]);
        fresh=true;
        return {aggregateType:'service-request',aggregateId:id,version,previous:{version:body.expectedVersion},
          next:{id:linkId,version,expiresAt:row.rows[0].expires_at.toISOString(),evidenceId:body.evidenceId},
          reason:'Reviewed owner summary prepared for one-time access.'};
      },project:async(_,mutation)=>receipt.parse(mutation.next)});
    return fresh?{...result,token}:result;
  });

  app.post('/api/v1/owner/continue',async(req,reply)=>{
    reply.header('Cache-Control','no-store');
    requireCsrf(req,config);
    const session=ownerSessionHash(req);
    if(!session)throw new ApiError(401,'OWNER_SESSION_REQUIRED','Sign in as a vehicle owner.');
    const {token}=z.object({token:z.string().regex(/^[A-Za-z0-9_-]{43}$/)}).strict().parse(req.body);
    await consumeAttempt(pool,config,'owner-continuation:'+session,10,600);
    const c=await pool.connect();
    try{
      await c.query('BEGIN');
      const account=(await c.query('SELECT * FROM public.current_vehicle_owner_session($1)',[session])).rows[0];
      if(!account)throw unavailable();
      // This scoped reader revalidates and locks current relationships through commit.
      const vehicles=await c.query('SELECT * FROM public.current_vehicle_owner_vehicles($1,$2)',[session,req.id]);
      const args=[account.organisation_id,account.site_id,account.owner_account_id,digest(token)];
      const link=(await c.query(`SELECT i.id,i.vehicle_id,i.customer_summary,r.public_reference,r.request_kind
        FROM request_continuations i JOIN service_requests r
        ON (r.organisation_id,r.site_id,r.id,r.version)=(i.organisation_id,i.site_id,i.request_id,i.request_version)
        WHERE i.organisation_id=$1 AND i.site_id=$2 AND i.owner_account_id=$3 AND i.token_digest=$4
        AND i.expires_at>clock_timestamp() AND r.status='converted' AND EXISTS (SELECT 1 FROM work_orders w WHERE (w.organisation_id,w.site_id,w.id,w.vehicle_id)=(r.organisation_id,r.site_id,r.work_order_id,i.vehicle_id)) FOR SHARE OF r`,args)).rows[0];
      if(!link||!vehicles.rows.some(v=>v.session_valid&&v.vehicle_id===link.vehicle_id))throw unavailable();
      const read=await c.query(`INSERT INTO request_continuation_reads(organisation_id,site_id,owner_account_id,continuation_id,correlation_id)
        SELECT organisation_id,site_id,owner_account_id,id,$5 FROM request_continuations
        WHERE organisation_id=$1 AND site_id=$2 AND owner_account_id=$3 AND token_digest=$4 AND expires_at>clock_timestamp()
        ON CONFLICT DO NOTHING RETURNING continuation_id`,[...args,req.id]);
      if(!read.rowCount)throw unavailable();
      await c.query('COMMIT');
      return {reference:link.public_reference,service:link.request_kind,summary:link.customer_summary};
    }catch(error){await c.query('ROLLBACK');throw error;}finally{c.release();}
  });
}

import {httpServerHandler} from 'cloudflare:node';
import Fastify,{type FastifyInstance} from 'fastify';
import {isIP} from 'node:net';
import {createApp,fastifyServerOptions} from './routes.js';
import {makePool} from './db.js';
import {OidcClient} from './oidc-client.js';
import {verifyBackchannelLogout} from './oidc-logout.js';
import {productionConfig,type ProductionIdentityEnv} from './cloudflare-production-config.js';
import {evidencePathBlocked} from './cloudflare-ingress.js';
import type {EvidenceServices} from './evidence.js';
import {workshopHrProductionLedger as reviewedProductionLedger} from './reviewed-production-ledger.js';
type Env=ProductionIdentityEnv&{HYPERDRIVE:{connectionString:string};AUTH_PRODUCTION:{fetch(request:Request):Promise<Response>};VMMS_EDGE_TOKEN:string};
const internal='https://vmms-production-api.internal';
const issuerOrigin='https://auth.raymond-gray.org';
const frontOrigin='https://vmms.raymond-gray.org';
const backchannel='/api/v1/auth/oidc/backchannel-logout';
const noStore={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const disabledEvidence:EvidenceServices={store:null,scanner:null,maxUploadBytes:10*1024*1024,allowedMediaTypes:new Set(),async close(){}};
const fail=(code:string,status=503)=>Response.json({error:{code,message:'The VMMS service is unavailable.'}},{status,headers:noStore});
async function equalSecret(candidate:string|null,secret:string|undefined){
 if(!candidate||!secret||secret.length<48)return false;
 const a=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(candidate)));
 const b=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(secret)));
 let equal=0;for(let i=0;i<a.length;i++)equal|=(a[i]??0)^(b[i]??0);return equal===0;
}
export default{
 async fetch(request:Request,env:Env):Promise<Response>{
  const u=new URL(request.url);
  if(u.origin!==internal||(!u.pathname.startsWith('/api/v1/')&&u.pathname!='/api/v1')||!await equalSecret(request.headers.get('x-vmms-edge-to-api'),env.VMMS_EDGE_TOKEN))return fail('VERIFIED_INGRESS_REQUIRED',403);
  const clientKey=request.headers.get('x-vmms-verified-client-ip');
  if(!clientKey||(!isIP(clientKey)&&!(clientKey==='auth-backchannel'&&u.pathname===backchannel&&request.method==='POST')))return fail('VERIFIED_INGRESS_REQUIRED',403);
  // Evidence explicitly disabled in this candidate; no storage, scanner or
  // background scan worker is configured and no acceptance can occur.
  if(evidencePathBlocked(u.pathname))return fail('EVIDENCE_FEATURE_DISABLED',503);
  let config;try{config=productionConfig(env,env.HYPERDRIVE.connectionString);}catch{return fail('PRODUCTION_CONFIG_NOT_READY');}
  const pool=makePool(env.HYPERDRIVE.connectionString);let app:FastifyInstance|undefined;
  try{
   const c=await pool.connect();
   try{
    await c.query('BEGIN READ ONLY');
    const checked=await c.query(`SELECT current_user='vmms_cf_runtime' AS role,current_database()='raymond_gray_vmms' AS db,
      NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND(rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolinherit)) AS restricted,
      NOT has_column_privilege(current_user,'public.staff_users','password_hash','SELECT') AS no_hash,
      NOT has_table_privilege(current_user,'public.staff_users','TRUNCATE') AS no_truncate_staff,
      NOT has_table_privilege(current_user,'public.work_orders','TRUNCATE') AS no_truncate_orders,
      NOT EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='public' AND tableowner=current_user) AS nonowner,
      NOT has_schema_privilege(current_user,'public','CREATE') AS no_schema_create,
      NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname=current_user)) AS no_role_memberships,
      has_table_privilege(current_user,'public.schema_migrations','SELECT') AND
      NOT has_table_privilege(current_user,'public.schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE') AS ledger_read_only,
      (SELECT count(*) FROM public.schema_migrations) IN (${reviewedProductionLedger.length},${reviewedProductionLedger.length-6}) AS migrated,
      (SELECT array_agg(name::text ORDER BY name COLLATE "C") FROM public.schema_migrations) IN ($1::text[],$2::text[]) AS exact_ledger,
      EXISTS(SELECT 1 FROM public.schema_migrations WHERE name='399_hv_permit_workflow.sql') AS exact_latest,
      CASE WHEN EXISTS(SELECT 1 FROM public.schema_migrations WHERE name='400_edge_personal_partner_hr_read.sql')
        THEN (SELECT count(*)=10 AND bool_and(has_table_privilege(current_user,c.oid,'SELECT')
          AND c.relrowsecurity AND c.relforcerowsecurity)
          FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
          WHERE n.nspname='public' AND c.relname IN ('vehicle_employee_profiles',
          'remuneration_statement_revisions','partner_claims','partner_claim_agreements',
          'partner_claim_managers','technician_reservations','vehicle_hr_requests',
          'vehicle_hr_decisions','vehicle_attendance_events','vehicle_hr_documents'))
          AND has_function_privilege(current_user,'public.payroll_calculation_access()','EXECUTE')
        ELSE true END AS edge_read_boundary,
      EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='work_orders'
        AND column_name='soh_percent' AND data_type='integer' AND is_nullable='YES') AS battery_column,
      has_column_privilege(current_user,'public.vehicles','registration','UPDATE') AND
      has_column_privilege(current_user,'public.vehicles','make','UPDATE') AND
      has_column_privilege(current_user,'public.vehicles','model','UPDATE') AND
      has_column_privilege(current_user,'public.vehicles','variant','UPDATE') AND
      has_column_privilege(current_user,'public.vehicles','powertrain','UPDATE') AND
      NOT has_column_privilege(current_user,'public.vehicles','vin','UPDATE') AND
      NOT has_column_privilege(current_user,'public.vehicles','customer_id','UPDATE') AS correction_privileges,
      has_function_privilege(current_user,'public.staff_session_has_recent_mfa(text,uuid)','EXECUTE') AND
      has_function_privilege(current_user,'public.record_staff_session_mfa(text,timestamptz)','EXECUTE') AND
      has_function_privilege(current_user,'public.change_staff_site_access(uuid,integer,boolean,boolean)','EXECUTE') AND
      has_function_privilege(current_user,'public.lock_membership(uuid,uuid)','EXECUTE') AND
      has_function_privilege(current_user,'public.lock_vehicle_g5_grant()','EXECUTE') AND
      has_function_privilege(current_user,'public.lock_vehicle_operation_grant(text)','EXECUTE') AND
      has_function_privilege(current_user,'public.lock_vehicle_payroll_grant(text)','EXECUTE') AND
      has_function_privilege(current_user,'public.lock_vehicle_payroll_approve_grant()','EXECUTE') AS financial_lock_access,
      has_function_privilege(current_user,'public.activate_verified_staff_account(uuid,integer)','EXECUTE') AND
      has_function_privilege(current_user,'public.my_partner_reservations()','EXECUTE') AND
      NOT has_any_column_privilege(current_user,'public.staff_identity_owner_actions','SELECT,INSERT,UPDATE,REFERENCES') AND
      NOT has_any_column_privilege(current_user,'public.staff_verified_enrollments','SELECT,INSERT,UPDATE,REFERENCES') AND
      NOT has_any_column_privilege(current_user,'public.staff_enrollment_observations','SELECT,INSERT,UPDATE,REFERENCES') AS identity_boundaries,
      (SELECT count(*)=5 AND bool_and(c.relrowsecurity AND c.relforcerowsecurity
        AND has_table_privilege(current_user,c.oid,'SELECT') AND has_table_privilege(current_user,c.oid,'INSERT')
        AND NOT has_table_privilege(current_user,c.oid,'UPDATE,DELETE,TRUNCATE'))
       FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname='public' AND c.relname IN ('work_order_technical_scope_reviews','work_order_g2_decisions',
         'vehicle_post_release_inspections','hv_responsibility_assignments','hv_permit_history'))
       AND has_function_privilege(current_user,'public.lock_hv_permit_grant(text,uuid,uuid,integer)','EXECUTE') AS decision_boundaries,
      (SELECT count(*)=4 AND bool_and(c.relrowsecurity AND c.relforcerowsecurity)
       FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname='public' AND c.relname IN ('work_orders','service_requests','staff_role_placements','vehicle_services_booking_links')) AS scoped_rls_forced,
      CASE WHEN EXISTS(SELECT 1 FROM public.schema_migrations WHERE name='401_service_catchment_recovery.sql')
       THEN (SELECT count(*)=5 AND bool_and(c.relrowsecurity AND c.relforcerowsecurity
        AND has_table_privilege(current_user,c.oid,'SELECT')
        AND (CASE WHEN c.relname='catchment_v2_identity_links' THEN NOT has_table_privilege(current_user,c.oid,'INSERT')
          ELSE has_table_privilege(current_user,c.oid,'INSERT') END)
        AND NOT has_table_privilege(current_user,c.oid,'UPDATE,DELETE,TRUNCATE'))
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'
        AND c.relname IN ('catchment_v2_identity_links','catchment_v2_requests','catchment_v2_deliveries',
         'catchment_v2_revision_reviews','catchment_v2_quote_bindings'))
        AND has_function_privilege(current_user,'public.lock_catchment_grant(text)','EXECUTE')
        AND has_column_privilege(current_user,'public.service_catchment_cases','state','UPDATE')
       ELSE to_regclass('public.catchment_v2_requests') IS NULL END AS catchment_boundary,
      CASE WHEN EXISTS(SELECT 1 FROM public.schema_migrations WHERE name='398_ev_report_share_revocations.sql')
        THEN EXISTS(SELECT 1 FROM pg_class c JOIN pg_roles r ON r.oid=c.relowner
          WHERE c.oid=to_regclass('public.ev_report_share_revocations') AND r.rolname='vmms_ev_share_history_owner'
          AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolinherit OR r.rolbypassrls)
          AND NOT has_schema_privilege(r.oid,'public','CREATE')
          AND NOT EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.roleid=r.oid AND (m.inherit_option OR m.set_option))
          AND c.relrowsecurity AND c.relforcerowsecurity
          AND has_table_privilege(current_user,c.oid,'SELECT') AND has_table_privilege(current_user,c.oid,'INSERT')
          AND NOT has_table_privilege(current_user,c.oid,'UPDATE,DELETE,TRUNCATE'))
        ELSE to_regclass('public.ev_report_share_revocations') IS NULL END AS revocation_boundary,
      CASE WHEN EXISTS(SELECT 1 FROM public.schema_migrations WHERE name='407_intake_evidence_reference_fix.sql')
       THEN has_table_privilege(current_user,'public.staff_invitation_actions','SELECT')
        AND NOT has_table_privilege(current_user,'public.staff_invitation_actions','INSERT,UPDATE,DELETE,TRUNCATE')
        AND has_function_privilege(current_user,'public.enqueue_staff_invitation_action(uuid,uuid,integer,text)','EXECUTE')
        AND has_function_privilege(current_user,'public.process_scoped_oidc_revocation(text,text,text,text,bigint,timestamptz,text)','EXECUTE')
        AND has_function_privilege(current_user,'public.invalidate_staff_site_role_access(uuid)','EXECUTE')
        AND has_function_privilege(current_user,'public.require_staff_offboarding_access()','EXECUTE')
        AND has_function_privilege(current_user,'public.staff_offboarding_candidates()','EXECUTE')
        AND has_function_privilege(current_user,'public.suspend_staff_employment_access(uuid,integer,uuid)','EXECUTE')
        AND NOT has_function_privilege(current_user,'public.lock_vehicle_hr_grant(text)','EXECUTE')
        AND has_column_privilege(current_user,'public.sensitive_read_events','action','INSERT')
       ELSE to_regclass('public.staff_invitation_actions') IS NULL END AS workshop_hr_boundary`,
      [reviewedProductionLedger,reviewedProductionLedger.slice(0,-6)]);
    if(Object.values(checked.rows[0]??{}).length!==23||Object.values(checked.rows[0]).some(x=>x!==true))throw Error('Production ACL/schema gate failed.');
    await c.query('ROLLBACK');
   }catch(e){await c.query('ROLLBACK').catch(()=>undefined);throw e;}finally{c.release();}
   if(typeof env.AUTH_PRODUCTION?.fetch!=='function')throw Error('Auth service binding is missing.');
   const issuerFetch=async(input:string|URL,init?:RequestInit):Promise<Response>=>{
    const target=new URL(input);
    if(target.origin!==issuerOrigin||target.username||target.password)throw Error('Noncanonical Auth destination.');
    let response:Response;
    try { response=await env.AUTH_PRODUCTION.fetch(new Request(target,{...init,redirect:'manual'})); }
    catch(error) {
     if(target.pathname==='/api/auth/oauth2/token') console.warn('VMMS OIDC token transport failed');
     throw error;
    }
    if(target.pathname==='/api/auth/oauth2/token' && !response.ok) {
     const body=await response.clone().json().catch(()=>null) as {error_description?:unknown}|null;
     const reasons:Record<string,string>={'client not found':'not-found','client is disabled':'disabled','client secret must be provided':'missing-secret','invalid client_secret':'secret-mismatch','client secret has expired':'expired','public client, client secret should not be received':'public-client'};
     const description=typeof body?.error_description==='string'?body.error_description:'';
     const reason=reasons[description]??(description.startsWith('client registered for ')?'method-mismatch':'unclassified');
     console.warn('VMMS OIDC token rejection',response.status,reason);
    }
    if(response.status>=300&&response.status<400)throw Error('Auth service unexpected redirect.');
    return response;
   };
   const oidc=new OidcClient(config,async(input,options)=>{const {body,...rest}=options;return issuerFetch(input,{...rest,...(body!==undefined?{body}:{})});});
   app=Fastify({...fastifyServerOptions(config),trustProxy:false,logger:false,routerOptions:{compile:false}});
   app.addHook('onResponse',async(req,reply)=>{
    if(req.routeOptions.url==='/api/v1/auth/oidc/callback') console.log('VMMS OIDC callback status',reply.statusCode,req.id);
   });
   app.addHook('onError',async(req,_reply,error)=>{const detail=error as {code?:unknown};const code=typeof detail.code==='string'&&/^[A-Z0-9_]{1,40}$/.test(detail.code)?detail.code:'none';console.warn('VMMS API failure',req.id,req.routeOptions.url??'unmatched',code);});
   await createApp(config,pool,oidc,disabledEvidence,(token,c)=>verifyBackchannelLogout(token,c,issuerFetch),undefined,app);
   await app.ready();
   const headers=new Headers(request.headers);headers.delete('x-vmms-edge-to-api');
   for(const name of ['x-forwarded-for','x-real-ip','cf-connecting-ip','cf-worker','forwarded'])headers.delete(name);
   const bodyAllowed=request.method!=='GET'&&request.method!=='HEAD';
   const forwarded=new Request(request.url,{method:request.method,headers,...(bodyAllowed&&request.body?{body:request.body,duplex:'half'} as RequestInit:{})});
   const adapter=httpServerHandler(app.server);const response=await adapter.fetch!(forwarded,{} as never,{} as never);
   const out=new Headers(response.headers);out.set('Cache-Control','no-store');out.set('X-Content-Type-Options','nosniff');
   if(out.has('location')){const target=new URL(out.get('location')!,frontOrigin);if(![frontOrigin,issuerOrigin].includes(target.origin)){await app.close();return fail('OIDC_REDIRECT_INVALID',502);}}
   const close=()=>app!.close().catch(()=>undefined);
   if(!response.body){await close();return new Response(null,{status:response.status,headers:out});}
   const reader=response.body.getReader();return new Response(new ReadableStream<Uint8Array>({
    async pull(controller){try{const next=await reader.read();if(next.done){controller.close();await close();}else controller.enqueue(next.value);}catch(e){controller.error(e);await close();}},
    async cancel(reason){await reader.cancel(reason).catch(()=>undefined);await close();}
   }),{status:response.status,statusText:response.statusText,headers:out});
  }catch{
   if(app)await app.close().catch(()=>undefined);else await pool.end().catch(()=>undefined);
   return fail('VMMS_PRODUCTION_PREFLIGHT_FAILED');
  }
 }
};

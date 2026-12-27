import { createHash,randomUUID } from 'node:crypto';
import { jwtVerify, type JWTVerifyGetKey } from 'jose';
import { z } from 'zod';
import { type Database,uuid } from './db.js';

const identitySchema=z.object({issuer:z.string().url().max(2048),subject:z.string().min(1).max(255)}).strict();
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
const identityHash=(identity:z.infer<typeof identitySchema>)=>digest(identity.issuer+'\n'+identity.subject);

/** Verify an ID token obtained by the person during the owner controlled ceremony. */
export async function verifyOwnerActionIdentity(token:string,issuer:string,audience:string,keys:JWTVerifyGetKey,now=new Date()) {
  const {payload}=await jwtVerify(token,keys,{issuer,audience,algorithms:['RS256'],currentDate:now,clockTolerance:5});
  const claims=z.object({iss:z.literal(issuer),sub:z.string().min(1).max(255),auth_time:z.number().int(),
    acr:z.literal('urn:raymond-gray:auth:mfa'),amr:z.array(z.string())}).parse(payload);
  const seconds=Math.floor(now.getTime()/1000);
  if(!claims.amr.includes('mfa')||claims.auth_time>seconds+30||claims.auth_time<seconds-300) throw new Error('Recent MFA is required.');
  return identitySchema.parse({issuer:claims.iss,subject:claims.sub});
}

export const ownerActionInput=z.discriminatedUnion('action',[
  z.object({action:z.enum(['bootstrap-operator','bootstrap-head']),operationId:uuid,organisationId:uuid,siteId:uuid,
    displayName:z.string().trim().min(1).max(120),evidenceReference:z.string().trim().min(1).max(200)}).strict(),
  z.object({action:z.literal('recover-identity'),operationId:uuid,organisationId:uuid,siteId:uuid,staffUserId:uuid,
    restoreAccess:z.boolean().default(false),evidenceReference:z.string().trim().min(1).max(200)}).strict(),
  z.object({action:z.literal('unlink-identity'),operationId:uuid,organisationId:uuid,siteId:uuid,staffUserId:uuid,
    evidenceReference:z.string().trim().min(1).max(200)}).strict(),
]);

/** Requires a privileged deployment-owner connection and a separately verified identity. Never exposed by the API. */
export async function runStaffIdentityOwnerAction(pool:Database,input:z.input<typeof ownerActionInput>,verified:z.infer<typeof identitySchema>) {
  const body=ownerActionInput.parse(input),identity=identitySchema.parse(verified);
  const c=await pool.connect();
  try {
    await c.query('BEGIN');
    const privilege=(await c.query(`SELECT current_user=pg_get_userbyid(t.relowner) OR r.rolsuper AS owner,
      r.rolsuper OR r.rolbypassrls AS bypass FROM pg_class t JOIN pg_roles r ON r.rolname=current_user
      WHERE t.oid='public.staff_identity_owner_actions'::regclass`)).rows[0];
    if(!privilege?.owner||!privilege.bypass) throw new Error('A privileged deployment owner connection is required.');
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`staff-identity-owner:${body.organisationId}:${body.siteId}`]);
    const site=await c.query('SELECT id FROM public.sites WHERE id=$1 AND organisation_id=$2',[body.siteId,body.organisationId]);
    if(!site.rowCount) throw new Error('The site does not belong to the organisation.');
    if((await c.query('SELECT 1 FROM public.staff_identity_owner_actions WHERE operation_id=$1',[body.operationId])).rowCount)
      throw new Error('This owner operation has already been used.');
    const linked=await c.query('SELECT staff_user_id FROM public.staff_identities WHERE issuer=$1 AND subject=$2',[identity.issuer,identity.subject]);
    let staffId:string,previous:string|null=null;
    if(body.action==='unlink-identity') {
      staffId=body.staffUserId;
      const membership=await c.query(`SELECT 1 FROM public.memberships WHERE user_id=$1 AND site_id=$2
        AND NOT EXISTS(SELECT 1 FROM public.memberships WHERE user_id=$1 AND site_id<>$2)`,[staffId,body.siteId]);
      const old=await c.query('SELECT issuer,subject FROM public.staff_identities WHERE staff_user_id=$1 AND issuer=$2 FOR UPDATE',[staffId,identity.issuer]);
      if(!membership.rowCount||old.rowCount!==1) throw new Error('Unlink requires a single site account with a current identity.');
      previous=identityHash({issuer:old.rows[0].issuer,subject:old.rows[0].subject});
      await c.query('DELETE FROM public.staff_identities WHERE staff_user_id=$1 AND issuer=$2',[staffId,identity.issuer]);
      await c.query('DELETE FROM public.staff_sessions WHERE user_id=$1',[staffId]);
      await c.query(`UPDATE public.memberships SET active=false,access_revision=access_revision+1,access_valid_after=clock_timestamp()
        WHERE user_id=$1 AND site_id=$2`,[staffId,body.siteId]);
    } else if(body.action==='recover-identity') {
      staffId=body.staffUserId;
      const membership=await c.query(`SELECT 1 FROM public.memberships WHERE user_id=$1 AND site_id=$2
        AND NOT EXISTS(SELECT 1 FROM public.memberships WHERE user_id=$1 AND site_id<>$2)`,[staffId,body.siteId]);
      if(!membership.rowCount||linked.rowCount) throw new Error('Recovery requires a single site account and an unlinked identity.');
      const old=await c.query('SELECT issuer,subject FROM public.staff_identities WHERE staff_user_id=$1 AND issuer=$2 FOR UPDATE',[staffId,identity.issuer]);
      if(old.rowCount!==1) {
        const last=await c.query(`SELECT action,previous_identity_hash FROM public.staff_identity_owner_actions
          WHERE staff_user_id=$1 AND site_id=$2 ORDER BY created_at DESC LIMIT 1`,[staffId,body.siteId]);
        if(old.rowCount||last.rows[0]?.action!=='unlink-identity') throw new Error('The current identity could not be established.');
        previous=last.rows[0].previous_identity_hash;
      } else previous=identityHash({issuer:old.rows[0].issuer,subject:old.rows[0].subject});
      await c.query('DELETE FROM public.staff_identities WHERE staff_user_id=$1 AND issuer=$2',[staffId,identity.issuer]);
      await c.query('INSERT INTO public.staff_identities(issuer,subject,staff_user_id) VALUES($1,$2,$3)',[identity.issuer,identity.subject,staffId]);
      await c.query('DELETE FROM public.staff_sessions WHERE user_id=$1',[staffId]);
      await c.query(`UPDATE public.memberships SET active=CASE WHEN $3 THEN true ELSE active END,
        access_revision=access_revision+1,access_valid_after=clock_timestamp()
        WHERE user_id=$1 AND site_id=$2`,[staffId,body.siteId,body.restoreAccess]);
    } else {
      const role=body.action==='bootstrap-operator'?'vmms-operator':'head-service-centre';
      const existing=await c.query(`SELECT 1 FROM public.staff_role_placements WHERE organisation_id=$1 AND site_id=$2
        AND role_code=$3 AND state='active'`,[body.organisationId,body.siteId,role]);
      const used=await c.query('SELECT 1 FROM public.staff_identity_owner_actions WHERE site_id=$1 AND action=$2',[body.siteId,body.action]);
      if(existing.rowCount||used.rowCount) throw new Error('This initial role has already been bootstrapped.');
      if(role==='head-service-centre'&&!(await c.query(`SELECT 1 FROM public.staff_role_placements WHERE organisation_id=$1
        AND site_id=$2 AND role_code='vmms-operator' AND state='active'`,[body.organisationId,body.siteId])).rowCount)
        throw new Error('Bootstrap the separate Operator first.');
      if(linked.rowCount) {
        staffId=linked.rows[0].staff_user_id;
        const active=await c.query('SELECT 1 FROM public.staff_users WHERE id=$1 AND active',[staffId]);
        const roles=await c.query("SELECT 1 FROM public.staff_role_placements WHERE staff_user_id=$1 AND state='active'",[staffId]);
        const membership=await c.query('SELECT 1 FROM public.memberships WHERE user_id=$1 AND site_id=$2 AND active',[staffId,body.siteId]);
        if(!active.rowCount||roles.rowCount||!membership.rowCount) throw new Error('The existing identity cannot be used for bootstrap.');
      } else {
        staffId=randomUUID();
        await c.query('INSERT INTO public.staff_users(id,username,display_name,active) VALUES($1,$2,$3,true)',[staffId,'staff-'+staffId,body.displayName]);
        await c.query('INSERT INTO public.staff_identities(issuer,subject,staff_user_id) VALUES($1,$2,$3)',[identity.issuer,identity.subject,staffId]);
        await c.query('INSERT INTO public.memberships(user_id,site_id,can_write,active) VALUES($1,$2,true,true)',[staffId,body.siteId]);
      }
      const placement=randomUUID();
      await c.query("INSERT INTO public.aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'staff-role-placement')",[placement,body.organisationId,body.siteId]);
      // The required staff attribution points to the bootstrap subject. The owner action records the actual database principal.
      await c.query(`INSERT INTO public.staff_role_placements(id,organisation_id,site_id,staff_user_id,role_code,created_by,updated_by)
        VALUES($1,$2,$3,$4,$5,$4,$4)`,[placement,body.organisationId,body.siteId,staffId,role]);
      await c.query(`INSERT INTO public.staff_role_placement_history(organisation_id,site_id,placement_id,revision,staff_user_id,role_code,state,changed_by)
        VALUES($1,$2,$3,1,$4,$5,'active',$4)`,[body.organisationId,body.siteId,placement,staffId,role]);
    }
    await c.query(`INSERT INTO public.staff_identity_owner_actions(operation_id,organisation_id,site_id,staff_user_id,action,
      database_principal,evidence_reference,previous_identity_hash,next_identity_hash) VALUES($1,$2,$3,$4,$5,session_user,$6,$7,$8)`,
    [body.operationId,body.organisationId,body.siteId,staffId,body.action,body.evidenceReference,previous,
      body.action==='unlink-identity'?null:identityHash(identity)]);
    await c.query('COMMIT');
    return {staffUserId:staffId};
  } catch(error) {await c.query('ROLLBACK');throw error;} finally {c.release();}
}

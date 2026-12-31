import { createHash,randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { lockAdvisoryRoots, runStaffCommand } from './commands.js';
import { type Database, scoped, type Scope, uuid } from './db.js';
import { ApiError } from './errors.js';
import { requireActiveReadMembership, recordSensitiveRead } from './sensitive-read-audit.js';

const siteAccessSchema = z.enum(['read-only','write-enabled']);
const accountRequestStateSchema = z.enum(['queued','provisioning','invitation-issued','active','suspended','failed']);
const requestInputSchema = z.object({
  email: z.email().trim().toLowerCase(),
  displayName: z.string().trim().min(1).max(120),
  siteAccess: siteAccessSchema,
  requestedRole:z.literal('head-service-centre').optional(),
  reason: z.string().trim().min(1).max(500),
}).strict();

const accountRequestSchema = z.object({
  id: uuid,
  displayName: z.string(),
  siteAccess: siteAccessSchema,
  requestedRole:z.literal('head-service-centre').nullable().optional(),
  state: accountRequestStateSchema,
  revision: z.number().int().positive(),
  createdAt: z.union([z.date(),z.iso.datetime({offset:true})]).transform(value=>value instanceof Date?value.toISOString():value),
}).strict();

const accountRequestListSchema = z.object({
  requests: z.array(accountRequestSchema.extend({email:z.email(),
    latestAction:z.object({action:z.enum(['resend','cancel']),state:z.enum(['queued','processing','completed','failed'])}).nullable().optional(),
    remoteState:z.enum(['queued','identity_created','invitation_sent','delivery_uncertain','enrolled','manual_review','expired','failed']).nullable(),
  })),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  totalCount: z.number().int().nonnegative(),
  totalPages: z.number().int().nonnegative(),
}).strict();

export async function requireOperatorRole(client:PoolClient,scope:Scope) {
  const found=await client.query(`SELECT 1
    FROM public.staff_role_placements p
    JOIN public.staff_role_profiles r ON r.code=p.role_code
    JOIN public.staff_users u ON u.id=p.staff_user_id
    JOIN public.memberships m ON m.user_id=p.staff_user_id AND m.site_id=p.site_id
    WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.staff_user_id=$3
      AND p.role_code='vmms-operator' AND p.state='active'
      AND r.active AND u.active AND m.active`,
  [scope.organisationId,scope.siteId,scope.actorId]);
  if (!found.rowCount) throw new ApiError(403,'OPERATOR_REQUIRED','Only the VMMS Operator can manage staff account requests.');
}

async function requireAccountRequestManager(client:PoolClient,scope:Scope) {
  const found=await client.query(`SELECT p.role_code FROM public.staff_role_placements p
    JOIN public.staff_role_profiles r ON r.code=p.role_code AND r.active
    JOIN public.staff_users u ON u.id=p.staff_user_id AND u.active
    JOIN public.memberships m ON m.user_id=p.staff_user_id AND m.site_id=p.site_id AND m.active
    WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.staff_user_id=$3 AND p.state='active'
      AND p.role_code IN ('vmms-operator','system-administrator')`,
  [scope.organisationId,scope.siteId,scope.actorId]);
  if(!found.rowCount) throw new ApiError(403,'OPERATOR_REQUIRED','A VMMS Operator or System Administrator is required to request accounts.');
  return found.rows.some(row=>row.role_code==='vmms-operator')?'operator' as const:'administrator' as const;
}

function requireWritableMembership(canWrite:boolean) {
  if (!canWrite) throw new ApiError(403,'READ_ONLY','Your site access does not permit account changes.');
}

function requestIdFor(scope:Scope,commandId:string) {
  const bytes=createHash('sha256')
    .update(`vmms-staff-account-request\0${scope.organisationId}\0${scope.siteId}\0${scope.actorId}\0${commandId}`)
    .digest().subarray(0,16);
  bytes[6]=(bytes[6]!&0x0f)|0x50;
  bytes[8]=(bytes[8]!&0x3f)|0x80;
  const hex=bytes.toString('hex');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}

/** Queue a site-scoped account request. This does not create an identity or send an invitation. */
export async function requestStaffAccountProvisioning(
  pool:Database,
  scope:Scope,
  commandId:string,
  input:z.input<typeof requestInputSchema>,
) {
  const body=requestInputSchema.parse(input);
  const id=requestIdFor(scope,uuid.parse(commandId));
  return runStaffCommand(pool,{
    scope,
    commandId,
    operation:'staff-account.provisioning-requested',
    targetAggregateId:id,
    payload:body,
    responseSchema:accountRequestSchema,
    lockSerializationRoots:client=>lockAdvisoryRoots(client,[
      `staff-account-requests:${scope.organisationId}:${scope.siteId}`,
      `workforce:${scope.organisationId}:${scope.siteId}`,
    ]),
    authorize:async(client,membership)=>{
      requireWritableMembership(membership.canWrite);
      const manager=await requireAccountRequestManager(client,scope);
      if(manager==='administrator' && body.requestedRole!=='head-service-centre')
        throw new ApiError(403,'HEAD_REQUEST_REQUIRED','System Administrators may request accounts for Head appointments.');
    },
    apply:async client=>{
      const duplicate=await client.query(`SELECT id FROM public.staff_account_provisioning_requests
        WHERE organisation_id=$1 AND site_id=$2 AND lower(email)=lower($3) LIMIT 1`,
      [scope.organisationId,scope.siteId,body.email]);
      if (duplicate.rowCount) throw new ApiError(409,'ACCOUNT_REQUEST_EXISTS','A request already exists for this email at this site. Review the existing request before continuing.');
      await client.query(`INSERT INTO public.aggregate_roots(id,organisation_id,site_id,aggregate_type)
        VALUES($1,$2,$3,'staff-account-provisioning')`,[id,scope.organisationId,scope.siteId]);
      await client.query(`INSERT INTO public.staff_account_provisioning_requests
        (id,organisation_id,site_id,email,display_name,site_access,requested_by,requested_role_code)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id,scope.organisationId,scope.siteId,body.email,body.displayName,body.siteAccess,scope.actorId,body.requestedRole??null]);
      return {
        aggregateId:id,
        aggregateType:'staff-account-provisioning',
        version:1,
        previous:{state:'absent'},
        next:{state:'queued',displayName:body.displayName,siteAccess:body.siteAccess,requestedRole:body.requestedRole??null},
        reason:body.reason,
      };
    },
    project:async client=>{
      const found=await client.query(`SELECT id,display_name AS "displayName",site_access AS "siteAccess",
        requested_role_code AS "requestedRole",state,revision,created_at AS "createdAt"
        FROM public.staff_account_provisioning_requests
        WHERE organisation_id=$1 AND site_id=$2 AND id=$3`,[scope.organisationId,scope.siteId,id]);
      if (!found.rowCount) throw new ApiError(500,'ACCOUNT_REQUEST_NOT_RECORDED','The account request could not be read after it was saved.');
      const {requestedRole,...legacy}=found.rows[0];
      return body.requestedRole?{...legacy,requestedRole}:legacy;
    },
  });
}

/** Return the Operator's paginated local requests without exposing other sites. */
export async function listStaffAccountProvisioningRequests(
  pool:Database,
  scope:Scope,
  requestId:string,
  page=1,
  pageSize=25,
) {
  const pageNumber=z.number().int().min(1).max(10000).parse(page);
  const size=z.number().int().min(1).max(50).parse(pageSize);
  return scoped(pool,scope,async client=>{
    await requireActiveReadMembership(client,scope);
    await requireAccountRequestManager(client,scope);
    const count=await client.query(`SELECT count(*)::int AS total
      FROM public.staff_account_provisioning_requests
      WHERE organisation_id=$1 AND site_id=$2`,[scope.organisationId,scope.siteId]);
    const totalCount=(count.rows[0] as {total:number}).total;
    const actionsAvailable=(await client.query("SELECT to_regclass('public.staff_invitation_actions') IS NOT NULL AS available")).rows[0]?.available===true;
    const actionProjection=actionsAvailable?`,(SELECT jsonb_build_object('action',a.action,'state',a.state) FROM public.staff_invitation_actions a
       WHERE a.request_id=staff_account_provisioning_requests.id ORDER BY a.created_at DESC,a.id DESC LIMIT 1) AS "latestAction"`:'';
    const found=await client.query(`SELECT id,email,display_name AS "displayName",site_access AS "siteAccess",
      requested_role_code AS "requestedRole",remote_state AS "remoteState",state,revision,created_at AS "createdAt"${actionProjection}
      FROM public.staff_account_provisioning_requests
      WHERE organisation_id=$1 AND site_id=$2
      ORDER BY created_at DESC,id DESC LIMIT $3 OFFSET $4`,
    [scope.organisationId,scope.siteId,size,(pageNumber-1)*size]);
    await recordSensitiveRead(client,scope,'staff-account-requests-read-prepared',found.rowCount??0,requestId);
    return accountRequestListSchema.parse({
      requests:found.rows,
      page:pageNumber,
      pageSize:size,
      totalCount,
      totalPages:Math.ceil(totalCount/size),
    });
  });
}

export const staffAccountProvisioningRequestInputSchema=requestInputSchema;

/** Activate only the subject observed by the private Auth worker, after an Operator review. */
export async function activateStaffAccount(pool:Database,scope:Scope,commandId:string,requestId:string,input:unknown) {
  const id=uuid.parse(requestId);
  const body=z.object({expectedVersion:z.number().int().positive(),reason:z.string().trim().min(1).max(500)}).strict().parse(input);
  const response=z.object({id:uuid,staffUserId:uuid,revision:z.number().int().positive()}).strict();
  return runStaffCommand(pool,{
    scope,commandId,operation:'staff-account.activated',targetAggregateId:id,payload:body,responseSchema:response,
    lockSerializationRoots:client=>lockAdvisoryRoots(client,[`workforce:${scope.organisationId}:${scope.siteId}`]),
    authorize:async(client,membership)=>{
      requireWritableMembership(membership.canWrite);
      const manager=await requireAccountRequestManager(client,scope);
      if(manager!=='operator') throw new ApiError(403,'OPERATOR_REQUIRED','Only the VMMS Operator can activate staff access.');
    },
    apply:async client=>{
      const current=await client.query(`SELECT state,revision,remote_state FROM public.staff_account_provisioning_requests
        WHERE organisation_id=$1 AND site_id=$2 AND id=$3`,[scope.organisationId,scope.siteId,id]);
      const row=current.rows[0] as {state:string;revision:number;remote_state:string|null}|undefined;
      if(!row) throw new ApiError(404,'ACCOUNT_REQUEST_NOT_FOUND','This account request is unavailable at this site.');
      if(row.revision!==body.expectedVersion||row.state!=='invitation-issued')
        throw new ApiError(409,'STALE_VERSION','The account request changed. Refresh and review it.');
      if(row.remote_state!=='enrolled') throw new ApiError(409,'ENROLLMENT_REQUIRED','Wait for verified enrollment before activating access.');
      let staffUserId:string;
      try {
        const result=await client.query('SELECT public.activate_verified_staff_account($1,$2) AS id',[id,body.expectedVersion]);
        staffUserId=uuid.parse(result.rows[0]?.id);
      } catch(error) {
        const code=(error as {code?:string}).code;
        if(code==='23505') throw new ApiError(409,'IDENTITY_CONFLICT','This identity is already linked. Use the reviewed recovery process.');
        if(code==='40001') throw new ApiError(409,'STALE_VERSION','The account request changed. Refresh and review it.');
        if(code==='42501') throw new ApiError(403,'ENROLLMENT_REQUIRED','Verified enrollment and Operator access are required.');
        throw error;
      }
      const next={id,staffUserId,revision:row.revision+1};
      return {aggregateId:id,aggregateType:'staff-account-provisioning',version:next.revision,
        previous:{state:row.state,revision:row.revision},next:{state:'active',...next},reason:body.reason};
    },
    project:async(_client,mutation)=>({id,staffUserId:(mutation.next as {staffUserId:string}).staffUserId,revision:mutation.version}),
  });
}

/** Queue an explicit Operator action. The worker owns remote delivery and never creates a new action ID on retry. */
export async function requestStaffInvitationAction(pool:Database,scope:Scope,commandId:string,requestId:string,input:unknown){
  const id=uuid.parse(requestId);
  const body=z.object({action:z.enum(['resend','cancel']),expectedVersion:z.number().int().positive(),
    reason:z.string().trim().min(1).max(500)}).strict().parse(input);
  const response=z.object({id:uuid,actionId:uuid,revision:z.number().int().positive()}).strict();
  return runStaffCommand(pool,{scope,commandId,operation:'staff-account.invitation-action-requested',
    targetAggregateId:id,payload:body,responseSchema:response,
    lockSerializationRoots:c=>lockAdvisoryRoots(c,[`workforce:${scope.organisationId}:${scope.siteId}`]),
    authorize:async(c,m)=>{
      requireWritableMembership(m.canWrite);await requireOperatorRole(c,scope);
      const available=(await c.query("SELECT to_regprocedure('public.enqueue_staff_invitation_action(uuid,uuid,integer,text)') IS NOT NULL AS available")).rows[0]?.available;
      if(!available)throw new ApiError(503,'INVITATION_ACTIONS_UNAVAILABLE','Invitation actions require the reviewed database update.');
    },
    apply:async c=>{
      const actionId=randomUUID();
      let revision:number;
      try{revision=z.number().int().positive().parse((await c.query(
        'SELECT public.enqueue_staff_invitation_action($1,$2,$3,$4) AS revision',
        [actionId,id,body.expectedVersion,body.action])).rows[0]?.revision);}
      catch(e){const code=(e as {code?:string}).code;
        if(code==='40001'||code==='23505')throw new ApiError(409,'INVITATION_CHANGED','Refresh the invitation before taking another action.');
        if(code==='42501')throw new ApiError(403,'OPERATOR_REQUIRED','Only the Operator can manage invitations.');
        throw e;}
      return {aggregateId:id,aggregateType:'staff-account-provisioning',version:revision,
        previous:{revision:body.expectedVersion},next:{revision,actionId,action:body.action,state:'action-queued'},reason:body.reason};
    },project:async(_c,m)=>({id,actionId:(m.next as {actionId:string}).actionId,revision:m.version})});
}

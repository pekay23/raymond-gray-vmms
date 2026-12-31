import { z } from 'zod';
import type { Config } from './config.js';
import { ApiError } from './errors.js';
import type { Database } from './db.js';

const statusSchema=z.object({
  issuer:z.string(),client_id:z.string(),realm_id:z.string(),subject:z.string(),
  status:z.enum(['active','suspended','absent']),version:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  revoked_at:z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable(),
}).strict();
const tokenSchema=z.object({access_token:z.string().min(1).max(16384),token_type:z.string(),expires_in:z.number().int().positive().max(300)});
const contextSchema=z.object({issuer:z.string(),client_id:z.string(),realm_id:z.string(),subject:z.string(),version:z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER)});
type Status=z.infer<typeof statusSchema>;
type Fetch=typeof fetch;
type RealmConfig=Pick<Config,'OIDC_ISSUER'|'OIDC_CLIENT_ID'|'VMMS_AUTH_REALM_ID'|'VMMS_AUTH_REALM_CLIENT_ID'|'VMMS_AUTH_REALM_CLIENT_SECRET'>;

export class StaffRealmGuard {
  private token:{value:string;until:number}|undefined;
  constructor(private readonly config:RealmConfig,private readonly fetcher:Fetch=fetch) {}
  private async accessToken() {
    if(this.token && this.token.until>Date.now()+5000)return this.token.value;
    const origin=new URL(this.config.OIDC_ISSUER).origin;
    const response=await this.fetcher(this.config.OIDC_ISSUER+'/oauth2/token',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
      headers:{'content-type':'application/x-www-form-urlencoded',accept:'application/json'},
      body:new URLSearchParams({grant_type:'client_credentials',client_id:this.config.VMMS_AUTH_REALM_CLIENT_ID!,
        client_secret:this.config.VMMS_AUTH_REALM_CLIENT_SECRET!,scope:'realm.membership.read',
        resource:origin+'/internal/v1/realm-memberships/check'}),
    });
    if(!response.ok)throw new Error('Service authentication unavailable.');
    const data=tokenSchema.parse(await response.json());
    if(data.token_type.toLowerCase()!=='bearer')throw new Error('Unexpected token type.');
    this.token={value:data.access_token,until:Date.now()+data.expires_in*1000};
    return data.access_token;
  }
  async check(subject:string):Promise<Status> {
    try {
      const access=await this.accessToken();
      const response=await this.fetcher(new URL('/internal/v1/realm-memberships/check',this.config.OIDC_ISSUER),{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
        headers:{authorization:'Bearer '+access,'content-type':'application/json',accept:'application/json'},
        body:JSON.stringify({subject}),
      });
      if(!response.ok){this.token=undefined;throw new Error('Membership check unavailable.');}
      const result=statusSchema.parse(await response.json());
      if(result.issuer!==this.config.OIDC_ISSUER||result.client_id!==this.config.OIDC_CLIENT_ID
        ||result.realm_id!==this.config.VMMS_AUTH_REALM_ID||result.subject!==subject
        ||(result.status==='absent'?(result.version!==0||result.revoked_at!==null):result.version<1)
        ||(result.status==='suspended'&&result.revoked_at===null)
        ||(result.revoked_at!==null&&result.revoked_at>Math.floor(Date.now()/1000)+60))throw new Error('Invalid membership response.');
      return result;
    } catch {
      throw new ApiError(503,'AUTH_MEMBERSHIP_UNAVAILABLE','Access verification is temporarily unavailable. Try again shortly.');
    }
  }
  async forLogin(subject:string,authenticatedAt?:number) {
    const membership=await this.check(subject);
    if(membership.status!=='active'||!authenticatedAt||!Number.isSafeInteger(authenticatedAt)
      ||authenticatedAt>Math.floor(Date.now()/1000)+30||authenticatedAt<Math.floor(Date.now()/1000)-300
      ||(membership.revoked_at!==null&&authenticatedAt<=membership.revoked_at)) {
      throw new ApiError(403,'REALM_ACCESS_REQUIRED','Your VMMS access requires approval and a fresh sign-in.');
    }
    return membership.version;
  }
}

const guards=new WeakMap<Database,StaffRealmGuard>();
export function registerStaffRealmGuard(pool:Database,config:Config,fetcher?:Fetch) {
  if(config.VMMS_AUTH_REALM_REQUIRED)guards.set(pool,new StaffRealmGuard(config,fetcher));
}
export function staffRealmGuard(pool:Database) {return guards.get(pool);}
export async function checkStaffRealmSession(pool:Database,tokenHash:string,guard:StaffRealmGuard) {
  const result=await pool.query('SELECT * FROM public.current_staff_session_realm_context($1)',[tokenHash]);
  const context=contextSchema.safeParse(result.rows[0]);
  if(!context.success)return false;
  const membership=await guard.check(context.data.subject);
  const valid=membership.issuer===context.data.issuer&&membership.client_id===context.data.client_id&&membership.realm_id===context.data.realm_id
    &&membership.status==='active'&&membership.version===context.data.version;
  if(!valid)await pool.query('SELECT public.revoke_staff_session($1)',[tokenHash]);
  return valid;
}

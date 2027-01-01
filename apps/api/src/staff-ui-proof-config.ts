import type {Config} from './config.js';
import type {OidcProvider} from './oidc-client.js';

/** Local candidate only. These fixed names require separate hosted approval. */
export const staffUiProof={
 origin:'https://raymond-gray-vmms-ui-proof-stage.workers.dev',
 issuer:'https://raymond-gray-auth-staging.mazisiparkes.workers.dev/api/auth',
 database:'raymond_gray_vmms_employee_stage',role:'vmms_staff_ui_proof_worker',
 client:'rg-vmms-ui-proof-oidc-v1',realm:'rg-vmms-ui-proof',
 reader:'rg-vmms-ui-proof-membership-read-v1',
 invitationEmail:'vmms-ui-proof-switch-20261231@example.test',
 adminUser:'c02b4b5b-8b6f-4a31-8c09-1c81a9b90014',
 site:'c02b4b5b-8b6f-4a31-8c09-1c81a9b90012',
 switchUser:'c02b4b5b-8b6f-4a31-8c09-1c81a9b90013',
 subjects:['rg-vmms-ui-proof-admin-20261231','rg-vmms-ui-proof-switch-20261231'],
} as const;
export type StaffUiProofEnv={
 STAFF_UI_PROOF_ENABLED?:string;STAFF_UI_PROOF_FROM?:string;STAFF_UI_PROOF_UNTIL?:string;
 SESSION_SECRET?:string;OIDC_CLIENT_SECRET?:string;REALM_CLIENT_SECRET?:string;AUTH_STAGING_ACCESS_TOKEN?:string;
 VMMS_EMPLOYEE_STAGE_CLIENT_SECRET?:string;
 EMPLOYEE_STAGE_DB?:{connectionString:string};
 EMPLOYEE_WORKER_DB?:{connectionString:string};
 AUTH_STAGE?:{fetch(request:Request):Promise<Response>};
 ASSETS?:{fetch(request:Request):Promise<Response>};
};
export function staffUiProofConfig(env:StaffUiProofEnv,now=Date.now()):Config {
 const from=Date.parse(env.STAFF_UI_PROOF_FROM??''),until=Date.parse(env.STAFF_UI_PROOF_UNTIL??'');
 if(env.STAFF_UI_PROOF_ENABLED!=='synthetic-only'||!Number.isFinite(from)||!Number.isFinite(until)||
   from>now||until<=now||until-from>30*60*1000||!env.EMPLOYEE_STAGE_DB?.connectionString||
   !env.AUTH_STAGE?.fetch||!env.ASSETS?.fetch||
   [env.SESSION_SECRET,env.OIDC_CLIENT_SECRET,env.REALM_CLIENT_SECRET,env.AUTH_STAGING_ACCESS_TOKEN].some(s=>!s||s.length<32))
  throw new Error('The bounded synthetic UI proof is not enabled.');
 return {DATABASE_URL:env.EMPLOYEE_STAGE_DB.connectionString,SESSION_SECRET:env.SESSION_SECRET!,
  WEB_ORIGIN:staffUiProof.origin,OIDC_ISSUER:staffUiProof.issuer,OIDC_CLIENT_ID:staffUiProof.client,
  OIDC_CLIENT_SECRET:env.OIDC_CLIENT_SECRET!,OIDC_REQUIRE_MFA_ASSURANCE:true,
  OIDC_CALLBACK_URL:staffUiProof.origin+'/api/v1/auth/oidc/callback',
  OIDC_LOGOUT_CALLBACK_URL:staffUiProof.origin+'/api/v1/auth/oidc/logout/callback',
  VMMS_AUTH_REALM_REQUIRED:true,VMMS_AUTH_REALM_ID:staffUiProof.realm,
  VMMS_AUTH_REALM_CLIENT_ID:staffUiProof.reader,VMMS_AUTH_REALM_CLIENT_SECRET:env.REALM_CLIENT_SECRET!,
  VMMS_STAFF_ROLE_SWITCH_ENABLED:'true',VMMS_STAFF_ROLE_SWITCH_SITE_ID:staffUiProof.site,
  VMMS_STAFF_ROLE_SWITCH_TEST_USER_ID:staffUiProof.switchUser,
  TRUSTED_PROXY_CIDRS:[],PORT:4100,HOST:'127.0.0.1',NODE_ENV:'production',
  VMMS_DEPLOYMENT_STAGE:'staging',STAFF_MESSAGES_ENABLED:false,cloudflareVerifiedIngress:true,staffUiProofOnly:true};
}
export function syntheticOidcProvider(provider:OidcProvider):OidcProvider {
 return {
  createAuthorizationUrl:input=>provider.createAuthorizationUrl(input),
  createLogoutUrl:input=>provider.createLogoutUrl(input),
  async exchangeAuthorizationCode(input) {
   const subject=await provider.exchangeAuthorizationCode(input);
   if(subject.issuer!==staffUiProof.issuer||!staffUiProof.subjects.some(s=>s===subject.subject))
    throw new Error('Identity is outside the synthetic proof.');
   return subject;
  },
 };
}
export function staffUiProofPath(request:Request):'api'|'asset'|'deny' {
 const url=new URL(request.url);
 if(url.origin!==staffUiProof.origin)return 'deny';
 const p=url.pathname;
 if(p==='/api')return 'deny';
 if(!p.startsWith('/api/'))return request.method==='GET'||request.method==='HEAD'?'asset':'deny';
 const methods:Record<string,string[]>={
  '/api/v1/auth/oidc/start':['GET'],'/api/v1/auth/oidc/callback':['GET'],
  '/api/v1/auth/oidc/logout':['POST'],'/api/v1/auth/oidc/logout/callback':['GET'],
  '/api/v1/auth/oidc/backchannel-logout':['POST'],'/api/v1/session':['GET','DELETE'],
 };
 if(fixedMethods(methods,p,request.method))return 'api';
 const prefix='/api/v1/sites/'+staffUiProof.site+'/';
 if(!p.startsWith(prefix))return 'deny';
 const rest=p.slice(prefix.length);
 if(rest==='workspace-access')return request.method==='GET'?'api':'deny';
 if(rest==='staff/organogram'||rest==='staff/account-audit')return request.method==='GET'?'api':'deny';
 if(rest==='staff/test-role-switch'||rest==='staff/account-provisioning-requests')
  return ['GET','POST'].includes(request.method)?'api':'deny';
 if(rest==='staff/site-access')return request.method==='GET'?'api':'deny';
 if(rest==='staff/role-placements')return request.method==='POST'?'api':'deny';
 if(/^staff\/(role-placements\/[0-9a-f-]{36}\/end|site-access\/[0-9a-f-]{36}|account-provisioning-requests\/[0-9a-f-]{36}\/(activate|invitation-action|synthetic-proof-cancel|synthetic-proof-inbox))$/.test(rest))
  return request.method==='POST'?'api':'deny';
 return 'deny';
}
function fixedMethods(methods:Record<string,string[]>,path:string,method:string){
 return Object.hasOwn(methods,path)&&methods[path]!.includes(method);
}

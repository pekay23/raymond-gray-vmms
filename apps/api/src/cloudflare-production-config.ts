import type {Config} from './config.js';
const canonical='https://vmms.raymond-gray.org';
const issuer='https://auth.raymond-gray.org/api/auth';
export const productionVmmsClientId='iWhmINEHowvMTCbzcFLfjUPkLgLeDFDr';
const clientId=productionVmmsClientId;
export type ProductionIdentityEnv={
 SESSION_SECRET:string;OIDC_CLIENT_SECRET:string;OIDC_CLIENT_ID:string;OIDC_ISSUER:string; WEB_ORIGIN:string;
 OIDC_CALLBACK_URL:string;OIDC_LOGOUT_CALLBACK_URL:string;OIDC_REQUIRE_MFA_ASSURANCE:string;
 STAFF_MESSAGES_ENABLED:string;EVIDENCE_MODE:string;CLOUDFLARE_PRODUCTION_ENABLED:string;
};
export function productionConfig(env:ProductionIdentityEnv,connectionString:string):Config{
 if(env.CLOUDFLARE_PRODUCTION_ENABLED!=='true'||env.EVIDENCE_MODE!=='disabled'||env.STAFF_MESSAGES_ENABLED!=='false'||
    env.SESSION_SECRET?.length<32||!env.SESSION_SECRET||env.OIDC_CLIENT_SECRET?.length<32||!env.OIDC_CLIENT_SECRET||
    env.OIDC_CLIENT_ID!==clientId||env.OIDC_ISSUER!==issuer||env.WEB_ORIGIN!==canonical||
    env.OIDC_CALLBACK_URL!==canonical+'/api/v1/auth/oidc/callback'||env.OIDC_LOGOUT_CALLBACK_URL!==canonical+'/api/v1/auth/oidc/logout/callback'||
    env.OIDC_REQUIRE_MFA_ASSURANCE!=='true') throw new Error('Explicit production identity/evidence/Worker preflight failed.');
 return {DATABASE_URL:connectionString,SESSION_SECRET:env.SESSION_SECRET,WEB_ORIGIN:canonical,OIDC_ISSUER:issuer,OIDC_CLIENT_ID:clientId,OIDC_CLIENT_SECRET:env.OIDC_CLIENT_SECRET,
 OIDC_REQUIRE_MFA_ASSURANCE:true,OIDC_CALLBACK_URL:env.OIDC_CALLBACK_URL,OIDC_LOGOUT_CALLBACK_URL:env.OIDC_LOGOUT_CALLBACK_URL,TRUSTED_PROXY_CIDRS:[],PORT:4100,HOST:'127.0.0.1',NODE_ENV:'production',VMMS_DEPLOYMENT_STAGE:'production',STAFF_MESSAGES_ENABLED:false,cloudflareVerifiedIngress:true};
}

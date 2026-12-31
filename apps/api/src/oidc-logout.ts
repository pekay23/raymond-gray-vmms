import { createHash } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, customFetch as joseCustomFetch } from 'jose';
import { z } from 'zod';
import type { Config } from './config.js';

type LogoutConfig=Pick<Config,'OIDC_ISSUER'|'OIDC_CLIENT_ID'|'NODE_ENV'|'VMMS_AUTH_REALM_REQUIRED'|'VMMS_AUTH_REALM_ID'>;

const logoutEvent = 'http://schemas.openid.net/event/backchannel-logout';
const discoverySchema = z.object({ issuer: z.url(), jwks_uri: z.url() });
const claimsSchema = z.object({
  iss: z.string().url(),
  aud: z.union([z.string(), z.array(z.string())]),
  iat: z.number().int().positive(),
  exp: z.number().int().positive(),
  jti: z.string().min(1).max(255),
  events: z.record(z.string(), z.unknown()),
  sub: z.string().min(1).max(255).optional(),
  sid: z.string().min(1).max(255).optional(),
  nonce: z.never().optional(),
}).passthrough();

export type VerifiedLogout = {
  issuer: string;
  clientId: string;
  subject?: string;
  sessionId?: string;
  issuedAt: Date;
  expiresAt: Date;
  jtiHash: string;
  realmRevocation?: { realmId:string; version:number; revokedAt:Date };
};

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const discoveryCache = new Map<string, { expiresAt: number; keys: Promise<ReturnType<typeof createRemoteJWKSet>> }>();

type IssuerFetch=(input:string|URL,init?:RequestInit)=>Promise<Response>;
async function remoteKeys(config: LogoutConfig, issuerFetch?:IssuerFetch) {
  const cached=issuerFetch?undefined:discoveryCache.get(config.OIDC_ISSUER);
  if(cached&&cached.expiresAt>Date.now()) return cached.keys;
  const issuer = new URL(config.OIDC_ISSUER);
  const discoveryUrl = new URL(`${issuer.pathname.replace(/\/$/, '')}/.well-known/openid-configuration`, issuer.origin);
  const keys=(issuerFetch??fetch)(discoveryUrl, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(5000) })
    .then(async response=>{
      if (!response.ok) throw new Error('OIDC discovery is unavailable.');
      const metadata = discoverySchema.parse(await response.json());
      if (metadata.issuer !== config.OIDC_ISSUER) throw new Error('OIDC discovery issuer mismatch.');
      const jwksUrl=new URL(metadata.jwks_uri);
      const developmentHttp=config.NODE_ENV!=='production'&&new Set(['localhost','127.0.0.1']).has(issuer.hostname)&&jwksUrl.protocol==='http:'&&new Set(['localhost','127.0.0.1']).has(jwksUrl.hostname);
      if ((jwksUrl.protocol!=='https:'&&!developmentHttp)||jwksUrl.username||jwksUrl.password||jwksUrl.search||jwksUrl.hash) throw new Error('OIDC signing keys must use an exact secure URL.');
      if(issuerFetch&&jwksUrl.origin!==issuer.origin)throw new Error('Worker signing keys must be on the exact issuer origin.');
      return createRemoteJWKSet(jwksUrl, { timeoutDuration: 5000, cooldownDuration: 30000, cacheMaxAge: 300000,...(issuerFetch?{[joseCustomFetch]:(url,options)=>issuerFetch(url,{...options,redirect:'error'})}:{}) });
    });
  if(issuerFetch) return keys; // No cross-request Worker I/O promise caching.
  const entry={expiresAt:Date.now()+10*60*1000,keys};
  discoveryCache.set(config.OIDC_ISSUER,entry);
  try { return await keys; }
  catch(error) { if(discoveryCache.get(config.OIDC_ISSUER)===entry) discoveryCache.delete(config.OIDC_ISSUER); throw error; }
}

export async function verifyBackchannelLogout(token: string, config: LogoutConfig, issuerFetch?:IssuerFetch): Promise<VerifiedLogout> {
  const keys = await remoteKeys(config,issuerFetch);
  const { protectedHeader, payload } = await jwtVerify(token, keys, {
    issuer: config.OIDC_ISSUER,
    audience: config.OIDC_CLIENT_ID,
    algorithms: ['RS256','EdDSA'],
    clockTolerance: 60,
    maxTokenAge: '5 minutes',
  });
  if (protectedHeader.typ !== 'logout+jwt') throw new Error('Invalid logout token type.');
  const claims = claimsSchema.parse(payload);
  if (Array.isArray(claims.aud) && (claims.aud.length!==1 || claims.aud[0]!==config.OIDC_CLIENT_ID)) {
    throw new Error('Logout tokens must target exactly one client.');
  }
  if (claims.nonce !== undefined) throw new Error('Logout tokens must not contain a nonce.');
  const eventKeys = Object.keys(claims.events);
  if (eventKeys.length !== 1 || eventKeys[0] !== logoutEvent || !claims.events[logoutEvent] || typeof claims.events[logoutEvent] !== 'object' || Array.isArray(claims.events[logoutEvent]) || Object.keys(claims.events[logoutEvent] as object).length !== 0) {
    throw new Error('Invalid back-channel logout event claim.');
  }
  if (!claims.sub && !claims.sid) throw new Error('Logout token has no session target.');
  const now = Math.floor(Date.now() / 1000);
  if (claims.iat > now + 60 || claims.exp <= now || claims.exp <= claims.iat || claims.exp - claims.iat > 600) throw new Error('Logout token is outside the accepted time window.');
  const scopedNames=['rg_realm_id','rg_membership_version','rg_revoked_at','rg_membership_status'];
  const scoped=scopedNames.some(name=>name in claims);
  let realmRevocation:VerifiedLogout['realmRevocation'];
  if (scoped) {
    const parsed=z.object({
      rg_realm_id:z.string().min(1).max(160),
      rg_membership_version:z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
      rg_revoked_at:z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
      rg_membership_status:z.literal('suspended'),
    }).parse(claims);
    if (!config.VMMS_AUTH_REALM_REQUIRED || parsed.rg_realm_id!==config.VMMS_AUTH_REALM_ID
      || !claims.sub || claims.sid || parsed.rg_revoked_at>claims.iat || claims.exp-claims.iat>120) {
      throw new Error('Invalid scoped realm revocation.');
    }
    realmRevocation={realmId:parsed.rg_realm_id,version:parsed.rg_membership_version,revokedAt:new Date(parsed.rg_revoked_at*1000)};
    if (!Number.isFinite(realmRevocation.revokedAt.getTime())) throw new Error('Invalid revocation cutoff.');
  }
  return {
    ...(realmRevocation?{realmRevocation}:{}),
    issuer: claims.iss,
    clientId: config.OIDC_CLIENT_ID,
    ...(claims.sub ? { subject: claims.sub } : {}),
    ...(claims.sid ? { sessionId: claims.sid } : {}),
    issuedAt: new Date(claims.iat * 1000),
    expiresAt: new Date(claims.exp * 1000),
    jtiHash: sha256(`${claims.iss}\n${config.OIDC_CLIENT_ID}\n${claims.jti}`),
  };
}

import { readFile,stat } from 'node:fs/promises';
import { createRemoteJWKSet } from 'jose';
import { z } from 'zod';
import { makePool } from '../src/db.js';
import { productionVmmsClientId } from '../src/cloudflare-production-config.js';
import { ownerActionInput,runStaffIdentityOwnerAction,verifyOwnerActionIdentity } from '../src/staff-identity-owner-action.js';

// Run manually by the deployment owner. The private file contains a short lived ID token.
try {
  const env=z.object({VMMS_IDENTITY_ACTION_FILE:z.string().min(1),VMMS_IDENTITY_OWNER_DATABASE_URL:z.url(),
    VMMS_IDENTITY_ISSUER:z.url(),VMMS_IDENTITY_CLIENT_ID:z.string().min(1),VMMS_IDENTITY_JWKS_URL:z.url(),
    VMMS_IDENTITY_OWNER_APPROVAL:z.string().min(1)}).parse(process.env);
  const db=new URL(env.VMMS_IDENTITY_OWNER_DATABASE_URL),issuer=new URL(env.VMMS_IDENTITY_ISSUER),jwks=new URL(env.VMMS_IDENTITY_JWKS_URL);
  if(issuer.protocol!=='https:'||jwks.protocol!=='https:'||jwks.origin!==issuer.origin||jwks.username||jwks.password)
    throw new Error('Invalid identity endpoint.');
  if(process.env.NODE_ENV==='production') {
    if(!db.hostname.endsWith('.neon.tech')||db.hostname.includes('-pooler')||db.pathname!=='/raymond_gray_vmms'
      ||process.env.VMMS_MIGRATION_BRANCH_ID!=='br-ancient-fire-bjnkcr4r'||env.VMMS_IDENTITY_ISSUER!=='https://auth.raymond-gray.org/api/auth'
      ||env.VMMS_IDENTITY_CLIENT_ID!==productionVmmsClientId)
      throw new Error('Invalid production target.');
  } else if(!['127.0.0.1','localhost'].includes(db.hostname)) throw new Error('Local rehearsals require a loopback database.');
  const file=await stat(env.VMMS_IDENTITY_ACTION_FILE);
  if(!file.isFile()||(file.mode&0o077)!==0) throw new Error('The action file must be private.');
  const data=z.object({action:ownerActionInput,idToken:z.string().min(1)}).strict().parse(JSON.parse(await readFile(env.VMMS_IDENTITY_ACTION_FILE,'utf8')));
  if(env.VMMS_IDENTITY_OWNER_APPROVAL!==`approve:${data.action.operationId}:${data.action.action}`) throw new Error('Owner approval is required.');
  const identity=await verifyOwnerActionIdentity(data.idToken,env.VMMS_IDENTITY_ISSUER,env.VMMS_IDENTITY_CLIENT_ID,createRemoteJWKSet(jwks));
  const pool=makePool(db.toString());
  try {await runStaffIdentityOwnerAction(pool,data.action,identity);} finally {await pool.end();}
  console.log('Staff identity owner action recorded.');
} catch {console.error('Staff identity owner action failed. Review the approved inputs and database permissions.');process.exitCode=1;}

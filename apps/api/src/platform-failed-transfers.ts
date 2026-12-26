import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Config } from './config.js';
import { type Database,type Scope,scoped } from './db.js';
import { ApiError } from './errors.js';
import { bookingSignature,digestBookingBody } from './platform-booking-envelope.js';
import { recordSensitiveRead,requireActiveReadMembership } from './sensitive-read-audit.js';

const path='/api/internal/vehicle-booking-transfers/review';
export const failedTransferQuery=z.object({
 cursor:z.string().min(1).max(500).optional(),view:z.enum(['failed','all']).default('failed'),limit:z.coerce.number().int().min(1).max(100).default(25),
}).strict();
const responseSchema=z.object({
 items:z.array(z.object({
  bookingReference:z.string().regex(/^RGV-[0-9]{5,12}$/),revision:z.number().int().positive(),
  deliveryState:z.enum(['REVIEW','RETRY','UNMATCHED','PENDING','DELIVERED']),lastAttemptAt:z.iso.datetime({offset:true}).nullable(),
  failureCategory:z.enum(['legacy_unmatched','review_required','delivery_failed']).nullable(),duplicateAttempts:z.number().int().nonnegative().default(0),
 }).strict()).max(100),nextCursor:z.string().min(1).max(500).nullable(),
}).strict();

export async function readPlatformFailedTransfers(
 pool:Database,scope:Scope,config:Config,raw:unknown,transport:typeof fetch=fetch,
) {
 const input=failedTransferQuery.parse(raw);
 const origin=config.VMMS_TRANSFER_REVIEW_ORIGIN??config.PLATFORM_TRANSFER_REVIEW_ORIGIN,
  keyId=config.VMMS_TRANSFER_REVIEW_KEY_ID??config.PLATFORM_TRANSFER_REVIEW_KEY_ID,
  secret=config.VMMS_TRANSFER_REVIEW_HMAC_SECRET??config.PLATFORM_TRANSFER_REVIEW_HMAC_SECRET,
  site=config.PLATFORM_TRANSFER_REVIEW_PLATFORM_SITE_ID,
  vmmsSite=config.VMMS_TRANSFER_REVIEW_SITE_ID??config.PLATFORM_TRANSFER_REVIEW_VMMS_SITE_ID;
 if(!origin||!keyId||!secret||!site||vmmsSite!==scope.siteId)
  throw new ApiError(404,'FEATURE_UNAVAILABLE','Platform transfer review is not configured for this site.');
 let url:URL;
 try {
  const base=new URL(origin);
  if(base.protocol!=='https:'||base.username||base.password||base.search||base.hash||base.pathname!=='/')
   throw new Error('Invalid origin');
  url=new URL(path,base);
 } catch { throw new ApiError(503,'TRANSFER_REVIEW_UNAVAILABLE','Platform transfer review is unavailable.'); }
 const authorize=async()=>scoped(pool,scope,async client=>{
  await requireActiveReadMembership(client,scope);
  const grant=await client.query('SELECT public.lock_vehicle_operation_grant($1) AS snapshot',['platform.transfer.review']);
  if(!grant.rows[0]?.snapshot)throw new ApiError(403,'TRANSFER_REVIEW_GRANT_REQUIRED','Current transfer review authority is required.');
 });
 await authorize();
 const rawBody=Buffer.from(JSON.stringify({siteId:site,...input}));
 const headers={keyId,timestamp:new Date().toISOString(),deliveryId:randomUUID(),bodyDigest:digestBookingBody(rawBody)};
 const signature=bookingSignature(Buffer.from(secret),'POST',path,headers);
 let result:z.infer<typeof responseSchema>;
 try {
  const response=await transport(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
   headers:{'content-type':'application/json','x-platform-key-id':keyId,'x-platform-timestamp':headers.timestamp,
    'x-platform-delivery-id':headers.deliveryId,'x-platform-body-sha256':headers.bodyDigest,'x-platform-signature':signature},
   body:JSON.stringify({payloadBase64:rawBody.toString('base64')})});
  if(!response.ok)throw new Error('Remote failure');
  // Bound the response before parsing, including chunked responses.
  const reader=response.body?.getReader();
  if(!reader)throw new Error('Empty response');
  const chunks:Uint8Array[]=[];let bytes=0;
  for(;;){const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;
   if(bytes>65536){await reader.cancel();throw new Error('Response too large');}chunks.push(part.value);}
  result=responseSchema.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
  if(result.items.length>input.limit)throw new Error('Invalid page size');
 } catch {throw new ApiError(503,'TRANSFER_REVIEW_UNAVAILABLE','Platform transfer review is temporarily unavailable.');}
 await scoped(pool,scope,async client=>{
  await requireActiveReadMembership(client,scope);
  const grant=await client.query('SELECT public.lock_vehicle_operation_grant($1) AS snapshot',['platform.transfer.review']);
  if(!grant.rows[0]?.snapshot)throw new ApiError(403,'TRANSFER_REVIEW_GRANT_REQUIRED','Current transfer review authority is required.');
  await recordSensitiveRead(client,scope,'platform-failed-transfers-read-prepared',result.items.length,headers.deliveryId);
 });
 return result;
}

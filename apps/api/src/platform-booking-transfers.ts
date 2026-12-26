import { z } from 'zod';
import type { Database, Scope } from './db.js';
import { scoped } from './db.js';
import { ApiError } from './errors.js';
import { requestAccess } from './service-requests.js';
import { recordSensitiveRead, requireActiveReadMembership } from './sensitive-read-audit.js';

const rowSchema=z.object({
  deliveryId:z.uuid(),
  bookingReference:z.string(),
  sourceRevision:z.number().int().positive(),
  outcome:z.enum(['created','already-applied','updated','needs-review','rejected']),
  failureCode:z.string().nullable(),
  receivedAt:z.date(),
  requestId:z.uuid().nullable(),
});

export async function listPlatformBookingTransfers(
  pool:Database,scope:Scope,readId:string,filter:'needs-review'|'all'='needs-review',page=1,
) {
  if(!Number.isInteger(page)||page<1||page>10000) throw new ApiError(400,'INVALID_PAGE','Choose a valid page.');
  return scoped(pool,scope,async client=>{
    await requireActiveReadMembership(client,scope);
    if(!await requestAccess(client,scope)) throw new ApiError(403,'ROLE_REQUIRED','Only customer care staff or the Head can review booking transfers.');
    const where=filter==='needs-review' ? "AND d.outcome IN ('needs-review','rejected')" : '';
    const params=[scope.organisationId,scope.siteId,25*(page-1)];
    const records=await client.query(`SELECT d.delivery_id AS "deliveryId",
      COALESCE(l.external_booking_reference,'Reference unavailable') AS "bookingReference",
      d.source_revision AS "sourceRevision",d.outcome,d.failure_code AS "failureCode",
      d.received_at AS "receivedAt",d.request_id AS "requestId"
      FROM platform_vehicle_booking_deliveries d
      LEFT JOIN platform_vehicle_booking_links l
        ON l.organisation_id=d.organisation_id AND l.site_id=d.site_id
        AND l.source_system=d.source_system AND l.external_booking_id=d.external_booking_id
      WHERE d.organisation_id=$1 AND d.site_id=$2 ${where}
      ORDER BY d.received_at DESC,d.delivery_id DESC LIMIT 25 OFFSET $3`,params);
    const count=await client.query(`SELECT count(*)::int AS count FROM platform_vehicle_booking_deliveries d
      WHERE d.organisation_id=$1 AND d.site_id=$2 ${where}`,params.slice(0,2));
    const items=z.array(rowSchema).parse(records.rows).map(row=>({...row,receivedAt:row.receivedAt.toISOString()}));
    await recordSensitiveRead(client,scope,'service-request-read-prepared',items.length,readId);
    return {items,totalCount:z.object({count:z.number().int().nonnegative()}).parse(count.rows[0]).count,page};
  });
}

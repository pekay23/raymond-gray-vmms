import { z } from 'zod';
import { type Database, type Scope, scoped, uuid } from './db.js';
import { recordSensitiveRead, requireActiveReadMembership } from './sensitive-read-audit.js';
import { ApiError } from './errors.js';

export const qualityInspectionReportQuery=z.object({
  date:z.iso.date(),page:z.coerce.number().int().min(1).max(10000).default(1),
  pageSize:z.coerce.number().int().min(1).max(50).default(20),
}).strict();
export const qualityInspectionReportSchema=z.object({
  date:z.iso.date(),timeZone:z.string(),
  items:z.array(z.object({
    id:uuid,workOrderId:uuid,reference:z.string(),vehicle:z.string(),registration:z.string().nullable(),
    outcome:z.enum(['passed','failed','not-tested','inconclusive']),reason:z.string(),inspector:z.string(),
    decidedAt:z.iso.datetime({offset:true}),
  })),
  holds:z.array(z.object({
    id:uuid,workOrderId:uuid,reference:z.string(),reason:z.string(),severity:z.enum(['stop','warning']),
    openedAt:z.iso.datetime({offset:true}),
  })),
  totalHolds:z.number().int().nonnegative(),
  pagination:z.object({page:z.number().int().positive(),pageSize:z.number().int().positive(),
    totalItems:z.number().int().nonnegative(),totalPages:z.number().int().nonnegative()}),
});

export async function readQualityInspectionReport(pool:Database,scope:Scope,requestId:string,raw:unknown) {
  const {date,page,pageSize}=qualityInspectionReportQuery.parse(raw);
  return scoped(pool,scope,async client=>{
    await requireActiveReadMembership(client,scope);
    const zone=await client.query('SELECT public.current_scoped_site_timezone() AS zone');
    const timeZone=z.string().min(1).parse(zone.rows[0]?.zone);
    const role=await client.query(`SELECT 1 FROM public.staff_role_placements p
      JOIN public.staff_role_profiles r ON r.code=p.role_code AND r.active
      WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.staff_user_id=$3
        AND p.state='active' AND p.role_code IN ('quality-inspector','head-service-centre') LIMIT 1`,
      [scope.organisationId,scope.siteId,scope.actorId]);
    if(!role.rowCount) throw new ApiError(403,'QUALITY_REPORT_ACCESS_REQUIRED','Quality report access is required for this site.');
    const source=`FROM public.vehicle_inspection_decisions d
      JOIN public.work_orders w ON w.organisation_id=d.organisation_id AND w.site_id=d.site_id AND w.id=d.work_order_id
      JOIN public.vehicles v ON v.organisation_id=w.organisation_id AND v.id=w.vehicle_id
      JOIN public.staff_users u ON u.id=d.inspector_id
      WHERE d.organisation_id=$1 AND d.site_id=$2
        AND d.decided_at >= ($3::date::timestamp AT TIME ZONE $4)
        AND d.decided_at < (($3::date+1)::timestamp AT TIME ZONE $4)`;
    const values=[scope.organisationId,scope.siteId,date,timeZone];
    const count=await client.query(`SELECT count(*)::int AS total ${source}`,values);
    const totalItems=z.number().int().nonnegative().parse(count.rows[0]?.total);
    const totalPages=Math.ceil(totalItems/pageSize),effectivePage=Math.min(page,Math.max(1,totalPages));
    const rows=await client.query(`SELECT d.id,d.work_order_id AS "workOrderId",w.reference,
      concat_ws(' ',v.make,v.model,v.variant) AS vehicle,v.registration,d.outcome,d.reason,
      u.display_name AS inspector,d.decided_at AS "decidedAt" ${source}
      ORDER BY d.decided_at DESC,d.id DESC LIMIT $5 OFFSET $6`,[...values,pageSize,(effectivePage-1)*pageSize]);
    const items=rows.rows.map(row=>({...row,decidedAt:new Date(row.decidedAt).toISOString()}));
    const holdSource=`FROM public.holds h JOIN public.work_orders w
      ON w.organisation_id=h.organisation_id AND w.site_id=h.site_id AND w.id=h.work_order_id
      WHERE h.organisation_id=$1 AND h.site_id=$2
        AND h.opened_at >= ($3::date::timestamp AT TIME ZONE $4)
        AND h.opened_at < (($3::date+1)::timestamp AT TIME ZONE $4)`;
    const holdCount=await client.query(`SELECT count(*)::int AS total ${holdSource}`,values);
    const totalHolds=z.number().int().nonnegative().parse(holdCount.rows[0]?.total);
    const holdRows=await client.query(`SELECT h.id,h.work_order_id AS "workOrderId",w.reference,h.reason,h.severity,
      h.opened_at AS "openedAt" ${holdSource} ORDER BY h.opened_at DESC,h.id DESC LIMIT 50`,values);
    const holds=holdRows.rows.map(row=>({...row,openedAt:new Date(row.openedAt).toISOString()}));
    const result=qualityInspectionReportSchema.parse({date,timeZone,items,holds,totalHolds,
      pagination:{page:effectivePage,pageSize,totalItems,totalPages}});
    await recordSensitiveRead(client,scope,'quality-inspection-report-read-prepared',items.length+holds.length,requestId);
    return result;
  });
}

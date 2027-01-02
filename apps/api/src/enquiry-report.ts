import {z} from 'zod';
import {type Database,type Scope,scoped,uuid} from './db.js';
import {ApiError} from './errors.js';
import {requestAccess} from './service-requests.js';
import {requireActiveReadMembership,recordSensitiveRead} from './sensitive-read-audit.js';

const channel=z.enum(['phone','email','walk-in','whatsapp','web','referral','other']);
const status=z.enum(['open','linked','closed']);
const count=z.number().int().nonnegative();
const filters=z.object({
  page:z.coerce.number().int().min(1).max(10000).default(1),
  pageSize:z.coerce.number().int().min(1).max(50).default(25),
  channel:channel.optional(),status:status.optional(),assignedTo:uuid.optional(),
  from:z.iso.datetime({offset:true}).optional(),until:z.iso.datetime({offset:true}).optional(),
}).strict().refine(q=>!q.from||!q.until||Date.parse(q.from)<Date.parse(q.until),{message:'Use an end time after the start time.'});

const projection=z.object({
  asOf:z.date(),total:count,items:z.array(z.object({
    channel,status,assignedTo:uuid,assignedToName:z.string(),enquiries:count,overdue:count,dueToday:count,
    unscheduled:count,oldestOverdueAt:z.iso.datetime({offset:true}).nullable(),
  }).strict()),
}).strict();

/** Count each enquiry once, preserving the acquisition channel, even if
 * an owner changes or several contacts link to the same service request. */
export async function readEnquiryReport(pool:Database,scope:Scope,requestId:string,raw:unknown) {
  const q=filters.parse(raw);
  return scoped(pool,scope,async c=>{
    await requireActiveReadMembership(c,scope);
    const allowed=await requestAccess(c,scope);
    const keys=[scope.organisationId,scope.siteId];
    const head=await c.query(`SELECT 1 FROM staff_role_placements p
      JOIN staff_role_profiles r ON r.code=p.role_code AND r.active
      JOIN staff_users u ON u.id=p.staff_user_id AND u.active
      WHERE p.organisation_id=$1 AND p.site_id=$2 AND p.staff_user_id=$3
        AND p.state='active' AND p.role_code='head-service-centre'`,[...keys,scope.actorId]);
    if(!allowed||!head.rowCount) throw new ApiError(403,'HEAD_REQUIRED','Only the Head of Service Centre can view this report.');

    // A single statement gives the totals and page the same snapshot. Use
    // server time and site midnight so overdue and due today never overlap.
    const data=await c.query(`WITH point AS (
        SELECT statement_timestamp() AS now_at,public.current_scoped_site_timezone() AS zone
      ), groups AS (
        SELECT f.channel,e.status,e.assigned_to AS "assignedTo",u.display_name AS "assignedToName",
          count(*)::int AS enquiries,
          count(*) FILTER (WHERE e.status<>'closed' AND e.callback_due_at<p.now_at)::int AS overdue,
          count(*) FILTER (WHERE e.status<>'closed' AND e.callback_due_at>=p.now_at
            AND (e.callback_due_at AT TIME ZONE p.zone)::date=(p.now_at AT TIME ZONE p.zone)::date)::int AS "dueToday",
          count(*) FILTER (WHERE e.callback_due_at IS NULL AND (e.status='open'
            OR (e.status='linked' AND e.next_action IS NOT NULL)))::int AS unscheduled,
          min(e.callback_due_at) FILTER (WHERE e.status<>'closed' AND e.callback_due_at<p.now_at) AS "oldestOverdueAt"
        FROM customer_enquiries e
        JOIN enquiry_contacts f ON (f.organisation_id,f.site_id,f.enquiry_id)=(e.organisation_id,e.site_id,e.id) AND f.version=1
        JOIN staff_users u ON u.id=e.assigned_to CROSS JOIN point p
        WHERE e.organisation_id=$1 AND e.site_id=$2
          AND ($3::text IS NULL OR e.status=$3) AND ($4::text IS NULL OR f.channel=$4)
          AND ($5::uuid IS NULL OR e.assigned_to=$5)
          AND ($6::timestamptz IS NULL OR f.recorded_at>=$6) AND ($7::timestamptz IS NULL OR f.recorded_at<$7)
        GROUP BY f.channel,e.status,e.assigned_to,u.display_name
      ), page AS (
        SELECT * FROM groups ORDER BY overdue DESC,"assignedToName","assignedTo",channel,status LIMIT $8 OFFSET $9
      ) SELECT now_at AS "asOf",(SELECT count(*)::int FROM groups) AS total,
        COALESCE((SELECT jsonb_agg(page ORDER BY overdue DESC,"assignedToName","assignedTo",channel,status) FROM page),'[]'::jsonb) AS items
        FROM point`,[...keys,q.status,q.channel,q.assignedTo,q.from,q.until,q.pageSize,(q.page-1)*q.pageSize]);
    const result=projection.parse(data.rows[0]);
    await recordSensitiveRead(c,scope,'customer-enquiry-read-prepared',result.items.length,requestId);
    return {...result,asOf:result.asOf.toISOString(),page:q.page,pageSize:q.pageSize};
  });
}

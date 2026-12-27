import { z } from 'zod';
import { type Database,type Scope,scoped,uuid } from './db.js';
import { recordSensitiveRead,requireActiveReadMembership } from './sensitive-read-audit.js';

export async function readMyPartnerTasks(pool:Database,scope:Scope,requestId:string) {
  return scoped(pool,scope,async client=>{
    await requireActiveReadMembership(client,scope);
    const rows=await client.query('SELECT * FROM public.my_partner_reservations()');
    const items=rows.rows.map(row=>z.object({id:uuid,work_order_id:uuid,starts_at:z.date(),ends_at:z.date(),
      state:z.enum(['confirmed','released','cancelled'])}).transform(r=>({
        id:r.id,workOrderId:r.work_order_id,startsAt:r.starts_at.toISOString(),endsAt:r.ends_at.toISOString(),state:r.state,
      })).parse(row));
    await recordSensitiveRead(client,scope,'partner-tasks-read-prepared',items.length,requestId);
    return {items};
  });
}

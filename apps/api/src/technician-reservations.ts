import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Database, Scope } from './db.js';
import { scoped, uuid } from './db.js';
import { ApiError } from './errors.js';

export const createReservationSchema=z.object({
  commandId:uuid,
  affiliationId:uuid,
  workOrderId:uuid,
  personId:uuid,
  engagementCapacity:z.enum(['rg-permanent','rg-casual','facility-affiliated','independent']),
  startsAt:z.iso.datetime({offset:true}),
  endsAt:z.iso.datetime({offset:true}),
  payeeKind:z.enum(['rg-employee','facility','individual']),
  payeeReference:z.string().trim().min(1).max(160),
}).strict().superRefine((value,context)=>{
  const from=Date.parse(value.startsAt),to=Date.parse(value.endsAt);
  if(to<=from||to-from>24*60*60*1000) context.addIssue({code:'custom',path:['endsAt'],message:'Choose a positive reservation of at most 24 hours.'});
  const expected=value.engagementCapacity==='facility-affiliated'?'facility'
    :value.engagementCapacity==='independent'?'individual':'rg-employee';
  if(value.payeeKind!==expected) context.addIssue({code:'custom',path:['payeeKind'],message:'Payee must match engagement capacity.'});
});
export type CreateReservation=z.infer<typeof createReservationSchema>;

export async function createTechnicianReservation(pool:Database,scope:Scope,raw:CreateReservation) {
  const input=createReservationSchema.parse(raw);
  const fingerprint=createHash('sha256').update(JSON.stringify(input)).digest('hex');
  return scoped(pool,scope,async client=>{
    const membership=await client.query('SELECT public.lock_membership($1,$2) AS can_write',[scope.actorId,scope.siteId]);
    if(membership.rows[0]?.can_write!==true) throw new ApiError(403,'SITE_FORBIDDEN','Current writable site membership is required.');
    const grant=await client.query('SELECT public.lock_vehicle_operation_grant($1) AS snapshot',['schedule.reservation.create']);
    if(!grant.rows[0]?.snapshot) throw new ApiError(403,'RESERVATION_GRANT_REQUIRED','Current scheduling authority is required.');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
      [`technician-reservation:${scope.organisationId}:${scope.siteId}:${scope.actorId}:${input.commandId}`]);
    const prior=await client.query('SELECT fingerprint,response FROM command_receipts WHERE organisation_id=$1 AND site_id=$2 AND actor_id=$3 AND command_id=$4',
      [scope.organisationId,scope.siteId,scope.actorId,input.commandId]);
    if(prior.rowCount) {
      if(prior.rows[0].fingerprint!==fingerprint) throw new ApiError(409,'IDEMPOTENCY_CONFLICT','This command ID was used for different content.');
      return prior.rows[0].response as {id:string;version:number};
    }
    const affiliation=await client.query(`SELECT id FROM technician_affiliations
      WHERE organisation_id=$1 AND site_id=$2 AND id=$3 AND person_id=$4 AND capacity=$5
        AND approval_state='approved' AND effective_from<=$6::timestamptz
        AND (effective_until IS NULL OR effective_until>=$7::timestamptz)
      FOR SHARE`,
      [scope.organisationId,scope.siteId,input.affiliationId,input.personId,input.engagementCapacity,input.startsAt,input.endsAt]);
    if(!affiliation.rowCount) throw new ApiError(409,'TECHNICIAN_INELIGIBLE','Current approved affiliation does not cover this reservation.');
    // A person can be booked across sites. Serialize on the global person ID.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
      [`technician-person-reservation:${input.personId}`]);
    const order=await client.query('SELECT id FROM work_orders WHERE organisation_id=$1 AND site_id=$2 AND id=$3 FOR SHARE',
      [scope.organisationId,scope.siteId,input.workOrderId]);
    if(!order.rowCount) throw new ApiError(404,'WORK_ORDER_NOT_FOUND','The work order is unavailable at this site.');
    const id=randomUUID(),eventId=randomUUID();
    await client.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'technician-reservation')",
      [id,scope.organisationId,scope.siteId]);
    try {
      await client.query(`INSERT INTO technician_reservations
        (id,organisation_id,site_id,person_id,affiliation_id,work_order_id,engagement_capacity,
         contracting_party_id,payee_kind,payee_reference,reserved_interval,state,created_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$2,$8,$9,tstzrange($10::timestamptz,$11::timestamptz,'[)'),'confirmed',$12)`,
        [id,scope.organisationId,scope.siteId,input.personId,input.affiliationId,input.workOrderId,
          input.engagementCapacity,input.payeeKind,input.payeeReference,input.startsAt,input.endsAt,scope.actorId]);
    } catch(error) {
      if(typeof error==='object'&&error!==null&&'code' in error&&error.code==='23P01')
        throw new ApiError(409,'TECHNICIAN_BUSY','This technician has a conflicting confirmed reservation.');
      throw error;
    }
    const next={id,version:1,personId:input.personId,workOrderId:input.workOrderId,startsAt:input.startsAt,endsAt:input.endsAt,
      capacity:input.engagementCapacity,payeeKind:input.payeeKind,payeeReference:input.payeeReference,
      grantId:grant.rows[0].snapshot.id,grantRevision:grant.rows[0].snapshot.grant_revision};
    await client.query(`INSERT INTO domain_events
      (id,organisation_id,site_id,aggregate_id,aggregate_type,aggregate_version,actor_id,event_type,reason,previous_state,new_state)
      VALUES($1,$2,$3,$4,'technician-reservation',1,$5,'technician.reserved','Technician time reserved.',$6,$7)`,
      [eventId,scope.organisationId,scope.siteId,id,scope.actorId,JSON.stringify({}),JSON.stringify(next)]);
    const response={id,version:1};
    await client.query('INSERT INTO command_receipts(organisation_id,site_id,actor_id,command_id,fingerprint,response) VALUES($1,$2,$3,$4,$5,$6)',
      [scope.organisationId,scope.siteId,scope.actorId,input.commandId,fingerprint,JSON.stringify(response)]);
    await client.query('INSERT INTO outbox(id,organisation_id,site_id,event_id,payload) VALUES($1,$2,$3,$4,$5)',
      [randomUUID(),scope.organisationId,scope.siteId,eventId,JSON.stringify({eventId,aggregateId:id,aggregateType:'technician-reservation',version:1,eventType:'technician.reserved'})]);
    return response;
  });
}

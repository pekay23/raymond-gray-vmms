import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ApiError } from './errors.js';
import { type Database, type Scope, uuid } from './db.js';
import { runStaffCommand } from './commands.js';

const inputSchema = z.object({
  incidentId: uuid,
  expectedVersion: z.number().int().positive(),
  reason: z.string().trim().min(1).max(2000),
});
const resultSchema = z.object({ id: uuid, incidentId: uuid, status: z.literal('proposed'), version: z.number().int().positive() });

export async function proposeVehicleRecovery(pool: Database, scope: Scope, commandId: string, input: z.input<typeof inputSchema>) {
  const payload = inputSchema.parse(input);
  let incidentVersion = 0;
  let createdId = '';
  let grantSnapshot: unknown;
  return runStaffCommand(pool, {
    scope, commandId, operation: 'vehicle.recovery-proposed', targetAggregateId: payload.incidentId,
    payload, responseSchema: resultSchema,
    lockSerializationRoots: async client => {
      const row = await client.query('SELECT version,status FROM public.vehicle_incidents WHERE organisation_id=$1 AND site_id=$2 AND id=$3 FOR UPDATE',
        [scope.organisationId,scope.siteId,payload.incidentId]);
      if (!row.rowCount) throw new ApiError(404,'NOT_FOUND','Incident not found.');
      if (row.rows[0].status !== 'open') throw new ApiError(409,'INCIDENT_CLOSED','The incident is closed.');
      incidentVersion=Number(row.rows[0].version);
    },
    authorize: async (client, membership) => {
      if (!membership.canWrite) throw new ApiError(403,'READ_ONLY','This account cannot change this site.');
      const grant = await client.query('SELECT public.lock_recovery_request_grant() AS snapshot');
      if (!grant.rows[0]?.snapshot) throw new ApiError(403,'GRANT_REQUIRED','A current recovery request grant is required.');
      grantSnapshot = grant.rows[0].snapshot;
    },
    apply: async client => {
      if (incidentVersion !== payload.expectedVersion) throw new ApiError(409,'STALE_VERSION','Refresh the incident before requesting recovery.');
      const active = await client.query(`SELECT id FROM public.vehicle_recovery_requests WHERE organisation_id=$1 AND site_id=$2 AND incident_id=$3
        AND status IN ('proposed','approved','dispatched') LIMIT 1`,
        [scope.organisationId,scope.siteId,payload.incidentId]);
      if (active.rowCount) throw new ApiError(409,'RECOVERY_EXISTS','An active recovery request already exists for this incident.');
      createdId=randomUUID();
      await client.query(`INSERT INTO public.vehicle_recovery_requests(id,organisation_id,site_id,incident_id,requested_by,reason)
        VALUES($1,$2,$3,$4,$5,$6)`, [createdId,scope.organisationId,scope.siteId,payload.incidentId,scope.actorId,payload.reason]);
      await client.query('UPDATE public.vehicle_incidents SET version=version+1 WHERE organisation_id=$1 AND site_id=$2 AND id=$3',
        [scope.organisationId,scope.siteId,payload.incidentId]);
      return { aggregateId:payload.incidentId,aggregateType:'vehicle-incident',version:incidentVersion+1,
        reason:payload.reason,previous:{version:incidentVersion},next:{version:incidentVersion+1,recoveryRequestId:createdId,grantSnapshot} };
    },
    project: async () => ({id:createdId,incidentId:payload.incidentId,status:'proposed' as const,version:incidentVersion+1}),
  });
}

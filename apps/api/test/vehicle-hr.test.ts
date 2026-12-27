import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { Database } from '../src/db.js';
import { readVehicleHr, recordVehicleAttendance } from '../src/vehicle-hr.js';

const scope = { organisationId: randomUUID(), siteId: randomUUID(), actorId: randomUUID() };

function fixture(activeProfile = true) {
  const calls: { sql: string; args: unknown[] | undefined }[] = [];
  const client = {
    async query(sql: string, args?: unknown[]) {
      calls.push({ sql, args });
      const rows = (values: unknown[]) => ({ rows: values, rowCount: values.length });
      if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql) || /set_config|pg_advisory_xact_lock/.test(sql)) return rows([]);
      if (/lock_membership/.test(sql)) return rows([{ can_write: true }]);
      if (/lock_vehicle_hr_grant/.test(sql)) return rows([{ g: null }]);
      if (/unnest\(\$1::text\[\]\)/.test(sql)) return rows([]);
      if (/SELECT fingerprint,response/.test(sql)) return rows([]);
      if (/SELECT \* FROM vehicle_employee_profiles/.test(sql)) return rows(activeProfile ? [{
        employment_start: new Date('2020-01-01T00:00:00Z'), employment_end: null,
      }] : []);
      if (/FROM vehicle_attendance_events e/.test(sql)) return rows([]);
      if (/FROM vehicle_hr_requests r LEFT JOIN/.test(sql) || /FROM vehicle_employee_profiles/.test(sql)) return rows([]);
      if (/INSERT INTO (aggregate_roots|vehicle_attendance_events|domain_events|command_receipts|outbox|public.sensitive_read_events)/.test(sql)) return rows([]);
      throw Error('Unexpected query ' + sql);
    },
    release() {},
  };
  return { db: { connect: async () => client } as unknown as Database, calls };
}

test('self attendance uses the actor profile and records the actor as subject', async () => {
  const { db, calls } = fixture();
  const result = await recordVehicleAttendance(db, scope, randomUUID(), { kind: 'in' });
  assert.equal(result.state, 'in');
  const profile = calls.find(c => /SELECT \* FROM vehicle_employee_profiles/.test(c.sql));
  assert.deepEqual(profile?.args, [scope.organisationId, scope.siteId, scope.actorId]);
  const insert = calls.find(c => /INSERT INTO vehicle_attendance_events/.test(c.sql));
  assert.equal(insert?.args?.[3], scope.actorId);
  assert.equal(calls.at(-1)?.sql, 'COMMIT');
});

test('attendance fails closed when no current employment profile is visible', async () => {
  const { db, calls } = fixture(false);
  await assert.rejects(recordVehicleAttendance(db, scope, randomUUID(), { kind: 'in' }),
    (e: unknown) => typeof e === 'object' && e !== null && 'code' in e && e.code === 'EMPLOYMENT_REQUIRED');
  assert.equal(calls.at(-1)?.sql, 'ROLLBACK');
  assert.ok(!calls.some(c => /INSERT INTO vehicle_attendance_events/.test(c.sql)));
});

test('another employee attendance requires a current review grant', async () => {
  const { db, calls } = fixture();
  await assert.rejects(readVehicleHr(db, scope, randomUUID()),
    (e: unknown) => typeof e === 'object' && e !== null && 'code' in e && e.code === 'HR_GRANT_REQUIRED');
  assert.equal(calls.at(-1)?.sql, 'ROLLBACK');
  assert.ok(!calls.some(c => /FROM vehicle_attendance_events e/.test(c.sql)));
});

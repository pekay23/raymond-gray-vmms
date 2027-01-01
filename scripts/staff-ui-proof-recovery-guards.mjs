// Recovery is limited to an orphan from this exact bootstrap revision.
// A deployed Worker is handled by the normal disable/retire path.
import assert from 'node:assert/strict';
import {localMigrationLedger} from '../apps/api/src/local-migration-ledger.ts';
import {migrationChecksums} from '../apps/api/src/migration-checksums.ts';
import {names,employeeWorkerHyperdrive} from './staff-ui-proof-common.mjs';

export function requireOrphanMetadata({workerAbsent,authSettings,authSchedules,configs,confirmedId}) {
  assert.equal(workerAbsent,true,'A deployed Worker requires normal retirement');
  assert.ok(Array.isArray(authSettings?.bindings)&&Array.isArray(authSchedules?.schedules));
  assert.equal(authSchedules.schedules.length,0,'Auth staging schedules must be disabled');
  const pilotNames=['AUTH_SCOPED_REALM_REVOCATION','VMMS_SCOPED_LOGOUT_RECEIVER',
    'AUTH_EMPLOYEE_PILOT_ENABLED','AUTH_EMPLOYEE_PILOT_UNTIL'];
  assert.ok(!authSettings.bindings.some(b=>pilotNames.includes(b.name)),'Auth pilot must be retired');
  assert.ok(Array.isArray(configs));
  const matches=configs.filter(h=>h.name===names.hyperdrive);
  if(confirmedId==='none'){assert.equal(matches.length,0);return null;}
  assert.match(confirmedId,/^[a-f0-9]{32}$/i);
  assert.equal(matches.length,1);
  const hd=matches[0],o=hd.origin;
  assert.equal(hd.id,confirmedId);assert.equal(hd.caching?.disabled,true);
  assert.ok(['postgres','postgresql'].includes(o?.scheme));
  assert.equal(o?.host,'ep-ancient-snow-bjasmex7.c-3.eu-west-2.aws.neon.tech');
  assert.equal(o?.database,names.database);assert.equal(o?.user,names.role);assert.equal(Number(o?.port),5432);
  assert.notEqual(hd.id,employeeWorkerHyperdrive);
  return hd.id;
}

export async function requireExactLedger(db) {
 const ledger=(await db.query('SELECT name,sha256 FROM public.schema_migrations ORDER BY name COLLATE "C"')).rows;
 assert.equal(ledger.length,localMigrationLedger.length,'Unexpected staging ledger length');
 for(let i=0;i<ledger.length;i++)assert.ok(ledger[i].name===localMigrationLedger[i]&&
  ledger[i].sha256===migrationChecksums[localMigrationLedger[i]],'Unexpected staging ledger checksum');
}

export async function requireNoRoleConnections(db) {
 const sessions=await db.query('SELECT 1 FROM pg_stat_activity WHERE usename=$1 AND pid<>pg_backend_pid()',[names.role]);
 assert.equal(sessions.rowCount,0,'Restricted role still has connections');
}

export async function requireOrphanRole(db,sha) {
  assert.match(sha,/^[a-f0-9]{40}$/);
  // PostgreSQL may grant the role creator ADMIN without INHERIT or SET.
  const result=await db.query(`SELECT current_database() AS db,current_user AS owner,
    EXISTS(SELECT 1 FROM public.schema_migrations WHERE name='404_staff_role_access_reauthentication.sql') AS ledger,
    r.rolcanlogin AND NOT(r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolinherit) AS restricted,
    shobj_description(r.oid,'pg_authid') AS marker,
    NOT EXISTS(SELECT 1 FROM pg_auth_members m WHERE
      m.member=r.oid OR (m.roleid=r.oid AND NOT
       (m.member=current_user::regrole AND m.admin_option AND NOT m.inherit_option AND NOT m.set_option))) AS no_memberships
    FROM pg_roles r WHERE r.rolname=$1`,[names.role]);
  assert.equal(result.rowCount,1,'Exact orphan role required');
  const r=result.rows[0];
  assert.equal(r.db,names.database);assert.equal(r.owner,names.owner);
  assert.equal(r.ledger,true);assert.equal(r.restricted,true);assert.equal(r.no_memberships,true);
  assert.equal(r.marker,'vmms-ui-proof-bootstrap:'+sha,'Bootstrap ownership marker mismatch');
  await requireExactLedger(db);
}

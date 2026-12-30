import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import pg from 'pg';
import { readOwnVehicleEmployeeProfile, readOwnVehiclePayrollStatements } from '../apps/api/src/vehicle-payroll-periods.ts';
import { listPartnerClaims } from '../apps/api/src/partner-claims.ts';
import { readVehicleHr } from '../apps/api/src/vehicle-hr.ts';
import { scoped } from '../apps/api/src/db.ts';

// This proof deliberately requires an empty, disposable loopback database.
assert.equal(process.env.VMMS_EDGE_DISPOSABLE, 'yes');
const target = new URL(process.env.VMMS_EDGE_OWNER_URL ?? '');
assert.equal(target.hostname, '127.0.0.1');
assert.equal(target.pathname, '/raymond_gray_vmms');
const owner = new pg.Pool({ connectionString: target.toString() });
const runtimeUrl = new URL(target);
runtimeUrl.username = 'vmms_cf_runtime';
runtimeUrl.password = 'synthetic-edge-fixture-only';
const runtime = new pg.Pool({ connectionString: runtimeUrl.toString() });
try {
  const empty = await owner.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'");
  assert.equal(empty.rows[0].n, 0, 'A fresh disposable database is required');
  await owner.query('CREATE ROLE vmms_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS');
  await owner.query("CREATE ROLE vmms_cf_runtime LOGIN PASSWORD 'synthetic-edge-fixture-only' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS");
  const directory = new URL('../apps/api/migrations/', import.meta.url);
  const files = (await readdir(directory)).filter(f => f.endsWith('.sql')).sort();
  const fix = '400_edge_personal_partner_hr_read.sql';
  for (const file of files.filter(f => f < fix)) {
    await owner.query(await readFile(new URL(file, directory), 'utf8'));
  }
  // Match only the pre-fix edge privileges needed by these read paths.
  await owner.query('GRANT USAGE ON SCHEMA public TO vmms_cf_runtime');
  await owner.query('GRANT EXECUTE ON FUNCTION public.lock_membership(uuid,uuid) TO vmms_cf_runtime');
  await owner.query('GRANT SELECT (id,organisation_id,code,name) ON public.sites TO vmms_cf_runtime');
  await owner.query('GRANT SELECT (user_id,site_id,can_write,active,membership_epoch) ON public.memberships TO vmms_cf_runtime');
  await owner.query('GRANT SELECT (id,display_name) ON public.staff_users TO vmms_cf_runtime');
  await owner.query('GRANT INSERT ON public.sensitive_read_events TO vmms_cf_runtime');
  await owner.query('GRANT SELECT ON public.staff_authority_grants TO vmms_cf_runtime');
  await owner.query('GRANT EXECUTE ON FUNCTION public.vehicle_hr_can(text),public.current_site_head_reader() TO vmms_cf_runtime');
  const org = randomUUID(), site = randomUUID(), actor = randomUUID(), other = randomUUID();
  await owner.query('INSERT INTO organisations(id,name) VALUES($1,$2)', [org, 'Synthetic organisation']);
  await owner.query('INSERT INTO sites(id,organisation_id,code,name) VALUES($1,$2,$3,$4)', [site, org, 'SYN', 'Synthetic site']);
  for (const [id, username] of [[actor, 'synthetic-a'], [other, 'synthetic-b']]) {
    await owner.query('INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,$2,$3,$4)', [id, username, username, 'unused']);
    await owner.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,true)', [id, site]);
    await owner.query("INSERT INTO vehicle_employee_profiles(id,organisation_id,site_id,staff_user_id,employment_class,employment_start,profile_revision) VALUES($1,$2,$3,$4,'permanent','2025-01-01',1)", [randomUUID(), org, site, id]);
  }
  const scope = { organisationId: org, siteId: site, actorId: actor };
  await assert.rejects(() => readOwnVehicleEmployeeProfile(runtime, scope), { code: '42501' });
  await assert.rejects(() => listPartnerClaims(runtime, scope), { code: '42501' });
  await owner.query(await readFile(new URL(fix, directory), 'utf8'));
  assert.equal((await readOwnVehicleEmployeeProfile(runtime, scope))?.employmentClass, 'permanent');
  assert.deepEqual(await readOwnVehiclePayrollStatements(runtime, scope), []);
  assert.equal((await listPartnerClaims(runtime, scope)).canAccess, false);
  const hr = await readVehicleHr(runtime, scope);
  assert.equal(hr.profiles.length, 1);
  assert.equal(hr.profiles[0].subjectId, actor);
  assert.deepEqual(hr.attendance, []);
  await assert.rejects(() => readVehicleHr(runtime, scope, other), { code: 'HR_GRANT_REQUIRED' });
  const visible = await scoped(runtime, scope, c => c.query('SELECT staff_user_id FROM public.vehicle_employee_profiles'));
  assert.deepEqual(visible.rows.map(r => r.staff_user_id), [actor]);
  const rights = await runtime.query("SELECT has_table_privilege(current_user,'public.vehicle_employee_profiles','INSERT,UPDATE,DELETE') AS writable, (SELECT rolbypassrls OR rolsuper FROM pg_roles WHERE rolname=current_user) AS bypass");
  assert.deepEqual(rights.rows[0], { writable: false, bypass: false });
  console.log('PASS restricted edge: pre-fix denial, own profile, empty statements, partner denial, cross-employee isolation and no write/bypass');
} finally {
  await runtime.end();
  await owner.end();
}

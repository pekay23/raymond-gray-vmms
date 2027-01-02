// Database-only portion of the protected bootstrap. Password stays in memory.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {reusableProvisionFragment} from './staff-ui-reusable-provision.ts';
import {changeStaffUiFixture} from './staff-ui-proof-fixture.ts';
const role='vmms_staff_ui_proof_worker';
const marker='vmms-ui-proof-bootstrap:061b76af99c70ef5c7d6d860704d33b60ac7a00a';
export async function createDisabledHyperdrive(create,origin){
 // Exactly one attempt. A provider rejection must never trigger LOGIN fallback.
 const hd=await create({name:'raymond-gray-vmms-ui-proof-stage',origin,caching:{disabled:true}});
 assert.match(hd.id,/^[a-f0-9]{32}$/i);
 return hd;
}
export async function prepareDisabledDatabase(pool,pg,password){
 assert.ok(typeof password==='string'&&password.length>=48);
 const pre=(await pool.query(`SELECT current_database()='raymond_gray_vmms_employee_stage' AS db,
  current_user='vmms_staging_owner' AS owner,
  NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=$1) AS no_role,
  to_regclass('public.vmms_ui_pilot_control_audit') IS NULL AS no_control,
  to_regclass('public.vmms_ui_fixture_receipts') IS NULL AS no_receipts,
  to_regprocedure('public.staff_ui_proof_queue_guard()') IS NULL AS no_guard`,[role])).rows[0];
 assert.ok(Object.values(pre).every(Boolean));
 await changeStaffUiFixture(pool,'check');
 const fragment=await reusableProvisionFragment(randomUUID());
 const c=await pool.connect();
 try{
  await c.query('BEGIN');
  await c.query('CREATE ROLE '+role+' NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS PASSWORD '+pg.escapeLiteral(password));
  await c.query('COMMENT ON ROLE '+role+' IS '+pg.escapeLiteral(marker));
  await c.query(fragment);
  assert.equal((await c.query('SELECT NOT rolcanlogin AS disabled FROM pg_roles WHERE rolname=$1',[role])).rows[0]?.disabled,true);
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}

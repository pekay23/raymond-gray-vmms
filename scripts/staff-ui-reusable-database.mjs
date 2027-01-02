// Database-only portion of the protected bootstrap. Password stays in memory.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {reusableProvisionFragment} from './staff-ui-reusable-provision.ts';
import {changeStaffUiFixture} from './staff-ui-proof-fixture.ts';
import {reusableControlSql} from './staff-ui-reusable-control.ts';
const role='vmms_staff_ui_proof_worker';
const marker='vmms-ui-proof-bootstrap:061b76af99c70ef5c7d6d860704d33b60ac7a00a';
export async function createDisabledHyperdrive(create,origin){
 // Exactly one provider attempt within the separately bounded validation window.
 const hd=await create({name:'raymond-gray-vmms-ui-proof-stage',origin,caching:{disabled:true}});
 assert.match(hd.id,/^[a-f0-9]{32}$/i);
 return hd;
}
async function control(pool,action,minutes=0){
 const c=await pool.connect();
 try{await c.query(reusableControlSql(action,randomUUID(),minutes));}
 catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
async function closeAndDrain(pool,drainMs){
 await control(pool,'close');
 const until=Date.now()+drainMs;
 for(;;){
  try{await control(pool,'check-drained');return;}
  catch(e){if(Date.now()>=until)throw Error('Restricted role not drained; owner review required',{cause:e});
   await new Promise(r=>setTimeout(r,Math.min(250,until-Date.now())));}
 }
}
export async function validateBootstrapOrigin(pool,create,origin,{timeoutMs=30000,drainMs=10000}={}){
 assert.ok(timeoutMs>0&&timeoutMs<=30000&&drainMs>=0&&drainMs<=10000);
 const abort=new AbortController();
 const stop=()=>abort.abort();
 process.once('SIGTERM',stop);process.once('SIGINT',stop);
 const timer=setTimeout(stop,timeoutMs);
 let attempted=false;
 try{
  // Password authentication expires after one minute even if the runner dies.
  attempted=true;await control(pool,'open',1);
  return await createDisabledHyperdrive(body=>create(body,abort.signal),origin);
 }finally{
  clearTimeout(timer);process.removeListener('SIGTERM',stop);process.removeListener('SIGINT',stop);
  if(attempted)await closeAndDrain(pool,drainMs);
 }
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

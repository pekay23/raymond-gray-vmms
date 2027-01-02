import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {reusableProvisionFragment,reusableDecommissionSql} from './staff-ui-reusable-provision.js';
import type {Pool} from 'pg';
import {reusableControlSql} from './staff-ui-reusable-control.js';
import {reusableFixtureSql} from './staff-ui-reusable-fixture.js';

/** Called exclusively by the disposable full-ledger test harness. */
export async function proveReusableLifecycle(owner:Pool,base:string){
 const url=new URL(base);assert.equal(url.hostname,'127.0.0.1');assert.equal(url.pathname,'/raymond_gray_vmms_employee_stage');
 const execute=async(sql:string)=>{
  const c=await owner.connect();
  try{await c.query(sql);}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 };
 const c=await owner.connect();
 try{await c.query('BEGIN');
 await c.query('CREATE ROLE vmms_staff_ui_proof_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS');
 await c.query("COMMENT ON ROLE vmms_staff_ui_proof_worker IS 'vmms-ui-proof-bootstrap:061b76af99c70ef5c7d6d860704d33b60ac7a00a'");
 await c.query(await reusableProvisionFragment(randomUUID()));await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 for(let i=0;i<2;i++){
  const seed=randomUUID();await execute(reusableFixtureSql('seed',seed));await execute(reusableFixtureSql('seed',seed));
  await execute(reusableControlSql('open',randomUUID(),1));
  await assert.rejects(execute(reusableFixtureSql('retire',randomUUID())));
  await execute(reusableControlSql('close',randomUUID()));
  await execute(reusableControlSql('check-drained',randomUUID()));
  const retire=randomUUID();await execute(reusableFixtureSql('retire',retire));await execute(reusableFixtureSql('retire',retire));
 }
 assert.equal((await owner.query('SELECT count(*)::int n FROM vmms_ui_fixture_receipts')).rows[0].n,4);
 await owner.query("UPDATE schema_migrations SET sha256=repeat('0',64) WHERE name='404_staff_role_access_reauthentication.sql'");
 try{await assert.rejects(execute(reusableFixtureSql('seed',randomUUID())));}
 finally{await owner.query("UPDATE schema_migrations SET sha256=$1 WHERE name='404_staff_role_access_reauthentication.sql'",[(await import('../apps/api/src/migration-checksums.js')).migrationChecksums['404_staff_role_access_reauthentication.sql']]);}
 await execute(await reusableDecommissionSql(randomUUID()));
 console.log('PASS reusable owner SQL: two full fixture cycles, replay, disabled guard, checksum denial and restricted decommission');
}

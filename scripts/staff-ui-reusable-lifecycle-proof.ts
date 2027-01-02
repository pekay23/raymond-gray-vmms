import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {reusableDecommissionSql} from './staff-ui-reusable-provision.js';
import {prepareDisabledDatabase} from './staff-ui-reusable-database.mjs';
import {createRequire} from 'node:module';
import {reusableConnectorCommand,requireReusableReceipt} from './staff-ui-reusable-connector.js';
import type {Pool} from 'pg';


/** Called exclusively by the disposable full-ledger test harness. */
export async function proveReusableLifecycle(owner:Pool,base:string){
 const url=new URL(base);assert.equal(url.hostname,'127.0.0.1');assert.equal(url.pathname,'/raymond_gray_vmms_employee_stage');
 const execute=async(sql:string)=>{
  const c=await owner.connect();
  try{await c.query(sql);}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 };
 const pg=createRequire(new URL('../apps/api/package.json',import.meta.url))('pg');
 await prepareDisabledDatabase(owner,pg,'synthetic-local-only-'.repeat(4));
 await assert.rejects(prepareDisabledDatabase(owner,pg,'synthetic-local-only-'.repeat(4)));
 const connector=async(action:'seed'|'retire'|'open'|'close'|'check-drained',id:string,minutes=0)=>{
  const cmd=reusableConnectorCommand(action,id,minutes);
  const client=await owner.connect();
  try{
   await client.query('BEGIN');
   let result;
   for(const statement of cmd.sql_statements)result=await client.query(statement);
   requireReusableReceipt(result!.rows,action,id);
   await client.query('COMMIT');
  }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
 };
 for(let i=0;i<2;i++){
  const seed=randomUUID();await connector('seed',seed);await connector('seed',seed);
  await connector('open',randomUUID(),1);
  await assert.rejects(connector('retire',randomUUID()));
  await connector('close',randomUUID());
  await connector('check-drained',randomUUID());
  const retire=randomUUID();await connector('retire',retire);await connector('retire',retire);
 }
 assert.equal((await owner.query('SELECT count(*)::int n FROM vmms_ui_fixture_receipts')).rows[0].n,4);
 await owner.query("UPDATE schema_migrations SET sha256=repeat('0',64) WHERE name='404_staff_role_access_reauthentication.sql'");
 try{await assert.rejects(connector('seed',randomUUID()));}
 finally{await owner.query("UPDATE schema_migrations SET sha256=$1 WHERE name='404_staff_role_access_reauthentication.sql'",[(await import('../apps/api/src/migration-checksums.js')).migrationChecksums['404_staff_role_access_reauthentication.sql']]);}
 await execute(await reusableDecommissionSql(randomUUID()));
 console.log('PASS reusable owner SQL: two full fixture cycles, replay, disabled guard, checksum denial and restricted decommission');
}

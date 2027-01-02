// Synthetic loopback-only owner-control proof. Never accepts a configured DB URL.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:net';
import {Pool} from 'pg';
import {localMigrationLedger} from '../apps/api/src/local-migration-ledger.js';
import {migrationChecksums} from '../apps/api/src/migration-checksums.js';
import {reusableControlSql} from './staff-ui-reusable-control.js';

test('owner control enforces exact ledger, bounded login, drain and replay',async()=>{
 const bin=(n:string)=>process.env.VMMS_PG_BIN?join(process.env.VMMS_PG_BIN,n):n;
 const server=createServer();
 await new Promise<void>(ok=>server.listen(0,'127.0.0.1',ok));
 const address=server.address();assert.ok(address&&typeof address!=='string');
 const port=address.port;
 await new Promise<void>((ok,bad)=>server.close(e=>e?bad(e):ok()));
 const dir=await mkdtemp(join(tmpdir(),'vmms-reusable-proof-'));
 let started=false, pool:Pool|undefined, worker:Pool|undefined;
 try{
  execFileSync(bin('initdb'),['-D',dir,'-A','trust','-U','postgres'],{stdio:'ignore'});
  execFileSync(bin('pg_ctl'),['-D',dir,'-l',join(dir,'server.log'),'-o','-h 127.0.0.1 -p '+port,'-w','start'],{stdio:'ignore'});
  started=true;
  const url='postgresql://postgres@127.0.0.1:'+port;
  const admin=new Pool({connectionString:url+'/postgres'});
  try{
   await admin.query('CREATE ROLE vmms_staging_owner LOGIN SUPERUSER');
   await admin.query('CREATE ROLE vmms_staff_ui_proof_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS');
   await admin.query("COMMENT ON ROLE vmms_staff_ui_proof_worker IS 'vmms-ui-proof-bootstrap:061b76af99c70ef5c7d6d860704d33b60ac7a00a'");
   await admin.query('CREATE DATABASE raymond_gray_vmms_employee_stage');
  }finally{await admin.end();}
  pool=new Pool({connectionString:'postgresql://vmms_staging_owner@127.0.0.1:'+port+'/raymond_gray_vmms_employee_stage'});
  await pool.query('CREATE TABLE public.schema_migrations(name text PRIMARY KEY,sha256 text NOT NULL)');
  for(const n of localMigrationLedger)await pool.query('INSERT INTO schema_migrations VALUES($1,$2)',[n,migrationChecksums[n]]);
  const run=async(action:Parameters<typeof reusableControlSql>[0],id=randomUUID(),minutes=0)=>{
   const c=await pool!.connect();
   try{await c.query(reusableControlSql(action,id,minutes));}
   catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
  };
  const init=randomUUID();await run('initialize',init); await run('initialize',init);
  const open=randomUUID();await run('open',open,2);
  const before=(await pool.query("SELECT rolvaliduntil FROM pg_roles WHERE rolname='vmms_staff_ui_proof_worker'")).rows[0].rolvaliduntil;
  await run('open',open,2);
  assert.equal(+(await pool.query("SELECT rolvaliduntil FROM pg_roles WHERE rolname='vmms_staff_ui_proof_worker'")).rows[0].rolvaliduntil,+before);
  worker=new Pool({connectionString:'postgresql://vmms_staff_ui_proof_worker@127.0.0.1:'+port+'/raymond_gray_vmms_employee_stage'});
  await worker.query('SELECT 1');
  await assert.rejects(run('check-drained'));
  await run('close');
  await assert.rejects(run('check-drained')); // NOLOGIN does not kill the existing connection.
  await assert.rejects(run('open',randomUUID(),2));
  await worker.end();worker=undefined;
  await run('check-drained');
  await pool.query("UPDATE schema_migrations SET sha256='bad' WHERE name=$1",[localMigrationLedger[0]]);
  await assert.rejects(run('open',randomUUID(),2));
  await pool.query('UPDATE schema_migrations SET sha256=$1 WHERE name=$2',[migrationChecksums[localMigrationLedger[0]],localMigrationLedger[0]]);
  await pool.query("COMMENT ON ROLE vmms_staff_ui_proof_worker IS 'foreign'");
  await assert.rejects(run('open',randomUUID(),2));
  assert.equal((await pool.query('SELECT count(*)::int n FROM vmms_ui_pilot_control_audit')).rows[0].n,4);
 }finally{
  await worker?.end();await pool?.end();
  if(started)execFileSync(bin('pg_ctl'),['-D',dir,'-m','fast','-w','stop'],{stdio:'ignore'});
  await rm(dir,{recursive:true,force:true});
 }
});

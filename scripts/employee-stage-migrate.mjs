// Explicit staging-only bootstrap. Never run against a business database.
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
const pg=createRequire(new URL('../apps/api/package.json',import.meta.url))('pg');
assert.equal(process.env.VMMS_EMPLOYEE_STAGE_BOOTSTRAP,'approved-empty-stage');
const url=(await readFile(process.env.VMMS_EMPLOYEE_STAGE_OWNER_URL_FILE,'utf8')).trim();
const pool=new pg.Pool({connectionString:url,connectionTimeoutMillis:15000});
const dir=new URL('../apps/api/migrations/',import.meta.url);
try{
 const db=(await pool.query("SELECT current_database() db,current_user actor,(SELECT count(*)::int FROM pg_tables WHERE schemaname='public') tables")).rows[0];
 assert.equal(db.db,'raymond_gray_vmms_employee_stage');assert.equal(db.actor,'vmms_staging_owner');assert.equal(db.tables,0);
 const names=(await readdir(dir)).filter(x=>x.endsWith('.sql')&&x<='401_staff_invitation_actions.sql').sort();
 assert.equal(names.at(-1),'401_staff_invitation_actions.sql');
 await pool.query('CREATE TABLE public.schema_migrations(name text PRIMARY KEY,sha256 text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())');
 for(const name of names){
  const sql=await readFile(new URL(name,dir),'utf8'),hash=createHash('sha256').update(sql).digest('hex'),c=await pool.connect();
  try{await c.query('BEGIN');await c.query(sql);await c.query('INSERT INTO public.schema_migrations(name,sha256) VALUES($1,$2)',[name,hash]);await c.query('COMMIT');}
  catch(e){await c.query('ROLLBACK');throw Error('Migration failed: '+name,{cause:e});}finally{c.release();}
 }
 await pool.query('GRANT vmms_staff_account_worker TO vmms_employee_stage_worker WITH INHERIT FALSE, SET FALSE');
 console.log('Staging migrations applied:',names.length,'with restricted direct function grants.');
}catch(e){console.error(e.message);process.exitCode=1;}finally{await pool.end();}

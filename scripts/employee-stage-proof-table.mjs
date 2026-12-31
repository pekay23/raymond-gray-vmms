// Staging-only one-shot proof reservation. Never run on a business database.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const pg=createRequire(new URL('../apps/api/package.json',import.meta.url))('pg');
assert.equal(process.env.VMMS_EMPLOYEE_STAGE_PROOF_TABLE,'approved-synthetic-only');
const pool=new pg.Pool({connectionString:(await readFile(process.env.VMMS_EMPLOYEE_STAGE_OWNER_URL_FILE,'utf8')).trim()});
const c=await pool.connect();
try{
 const r=(await c.query('SELECT current_database() db,current_user actor')).rows[0];
 assert.deepEqual(r,{db:'raymond_gray_vmms_employee_stage',actor:'vmms_staging_owner'});
 await c.query('BEGIN');
 await c.query('CREATE SCHEMA employee_stage_proof');
 await c.query('REVOKE ALL ON SCHEMA employee_stage_proof FROM PUBLIC');
 await c.query('CREATE TABLE employee_stage_proof.attempts(request_id uuid PRIMARY KEY, attempted_at timestamptz NOT NULL DEFAULT now())');
 await c.query('GRANT USAGE ON SCHEMA employee_stage_proof TO vmms_employee_stage_worker');
 await c.query('GRANT INSERT ON employee_stage_proof.attempts TO vmms_employee_stage_worker');
 await c.query('COMMIT');
 console.log('Created isolated synthetic one-shot reservation with insert-only worker access.');
}catch(e){await c.query('ROLLBACK').catch(()=>undefined);console.error(e.message);process.exitCode=1;}
finally{c.release();await pool.end();}

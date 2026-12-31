import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
const pg=createRequire(new URL('../apps/api/package.json',import.meta.url))('pg');
assert.equal(process.env.VMMS_EMPLOYEE_STAGE_BOOTSTRAP,'approved-empty-stage');
const pool=new pg.Pool({connectionString:(await readFile(process.env.VMMS_EMPLOYEE_STAGE_OWNER_URL_FILE,'utf8')).trim()});
const c=await pool.connect();
try{
 const db=(await c.query('SELECT current_database() db,current_user actor')).rows[0];
 assert.deepEqual(db,{db:'raymond_gray_vmms_employee_stage',actor:'vmms_staging_owner'});
 const dir=new URL('../apps/api/migrations/',import.meta.url),files=(await readdir(dir)).filter(x=>x.endsWith('.sql')&&x<='401_staff_invitation_actions.sql').sort();
 assert.equal(files.at(-1),'401_staff_invitation_actions.sql');
 const ledger=(await c.query('SELECT name,sha256 FROM public.schema_migrations ORDER BY name COLLATE "C"')).rows;
 assert.equal(ledger.length,files.length);
 for(let i=0;i<files.length;i++)assert.deepEqual(ledger[i],{name:files[i],sha256:createHash('sha256').update(await readFile(new URL(files[i],dir))).digest('hex')});
 // Temporary SET permission is needed to grant on functions owned by the NOLOGIN role.
 await c.query('BEGIN');
 await c.query('GRANT vmms_staff_account_function_owner TO vmms_staging_owner WITH SET TRUE');
 await c.query('SET LOCAL ROLE vmms_staff_account_function_owner');
 await c.query(`GRANT EXECUTE ON FUNCTION
  public.claim_staff_account_provisioning_request(integer),
  public.complete_staff_account_provisioning_request(uuid,uuid,text,text,text,integer,integer),
  public.defer_staff_enrollment(uuid,uuid,text,integer),public.next_staff_enrollment_observation(),
  public.observe_staff_enrollment(uuid,text,text,text),public.claim_staff_invitation_action(integer),
  public.complete_staff_invitation_action(uuid,uuid,text) TO vmms_employee_stage_worker`);
 await c.query('SET LOCAL ROLE NONE');
 await c.query('GRANT vmms_staff_account_function_owner TO vmms_staging_owner WITH SET FALSE');
 await c.query('GRANT SELECT ON public.schema_migrations TO vmms_employee_stage_worker');
 const roles=(await c.query(`SELECT pg_has_role('vmms_employee_stage_worker','vmms_staff_account_worker','MEMBER') member,
  pg_has_role('vmms_employee_stage_worker','vmms_staff_account_worker','USAGE') inherited,
  pg_has_role('vmms_employee_stage_worker','vmms_staff_account_worker','SET') can_set,
  has_table_privilege('vmms_employee_stage_worker','public.staff_account_provisioning_requests','SELECT') direct_read`)).rows[0];
 assert.deepEqual(roles,{member:true,inherited:false,can_set:false,direct_read:false});
 await c.query('COMMIT');console.log('Verified staging ledger and restricted worker grants.');
}catch(e){await c.query('ROLLBACK').catch(()=>undefined);console.error(e.message);process.exitCode=1;}
finally{c.release();await pool.end();}

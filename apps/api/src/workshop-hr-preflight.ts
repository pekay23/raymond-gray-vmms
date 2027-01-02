import assert from 'node:assert/strict';
import type {PoolClient} from 'pg';
import {catchmentProductionLedger,workshopHrProductionLedger} from './reviewed-production-ledger.js';

// Metadata only. The caller must independently identify the database and principal.
export async function checkWorkshopHrMetadata(client:PoolClient, stage:'before'|'after', principal:string) {
  await client.query('BEGIN READ ONLY');
  try {
    const ledger=(await client.query<{name:string}>('SELECT name FROM public.schema_migrations ORDER BY name COLLATE "C"')).rows.map(r=>r.name);
    assert.deepEqual(ledger,stage==='before'?catchmentProductionLedger:workshopHrProductionLedger);
    const checks=(await client.query(`SELECT current_user=$1 AS principal,
      current_database()='raymond_gray_vmms' AS database,
      EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime' AND rolcanlogin
        AND NOT (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolinherit)) AS restricted,
      NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname='vmms_cf_runtime')) AS no_memberships,
      NOT has_schema_privilege('vmms_cf_runtime','public','CREATE') AS no_create,
      has_table_privilege('vmms_cf_runtime','public.schema_migrations','SELECT') AND
      NOT has_table_privilege('vmms_cf_runtime','public.schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE') AS ledger_readonly,
      NOT has_column_privilege('vmms_cf_runtime','public.staff_users','password_hash','SELECT') AS no_hash` , [principal])).rows[0];
    assert.ok(Object.values(checks).every(v=>v===true),'Runtime identity or ACL boundary failed.');
    const boundary=(await client.query(`SELECT CASE WHEN $1='before' THEN
      to_regclass('public.staff_invitation_actions') IS NULL
      ELSE has_table_privilege('vmms_cf_runtime','public.staff_invitation_actions','SELECT')
       AND NOT has_table_privilege('vmms_cf_runtime','public.staff_invitation_actions','INSERT,UPDATE,DELETE,TRUNCATE')
       AND has_function_privilege('vmms_cf_runtime','public.enqueue_staff_invitation_action(uuid,uuid,integer,text)','EXECUTE')
       AND has_function_privilege('vmms_cf_runtime','public.process_scoped_oidc_revocation(text,text,text,text,bigint,timestamptz,text)','EXECUTE')
       AND has_function_privilege('vmms_cf_runtime','public.staff_offboarding_candidates()','EXECUTE')
       AND has_function_privilege('vmms_cf_runtime','public.suspend_staff_employment_access(uuid,integer,uuid)','EXECUTE')
       AND NOT has_function_privilege('vmms_cf_runtime','public.lock_vehicle_hr_grant(text)','EXECUTE') END AS hr`,[stage])).rows[0];
    assert.equal(boundary.hr,true,'HR privilege boundary failed.');
    await client.query('ROLLBACK');
    return {stage,ledgerCount:ledger.length,checks,hrBoundary:true};
  } catch(error) {
    await client.query('ROLLBACK').catch(()=>undefined);
    throw error;
  }
}

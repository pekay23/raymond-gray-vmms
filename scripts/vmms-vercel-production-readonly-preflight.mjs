// Metadata only. Run with the existing API project's production environment.
import pg from 'pg';
import {inspectStaffSignIn} from './vmms-vercel-identity-preflight.mjs';
import {reviewedProductionLedger} from '../apps/api/src/reviewed-production-ledger.ts';
import {vercelProductionMigrationPlan} from '../apps/api/src/migration-plan.ts';

async function main(){
 if(process.env.VMMS_DEPLOYMENT_STAGE!=='production'||!process.env.DATABASE_URL)
  throw new Error('PREFLIGHT_CONFIGURATION');
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:10000,statement_timeout:10000,max:1});
 try{
  const client=await pool.connect();
  try{
   await client.query('BEGIN READ ONLY');
   const checks=(await client.query(`SELECT current_database()='raymond_gray_vmms' AS expected_database,
     current_user='vmms_runtime' AS expected_runtime,
     NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND
       (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole)) AS restricted,
     NOT EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='public' AND tableowner=current_user) AS nonowner,
     NOT has_schema_privilege(current_user,'public','CREATE') AS no_schema_create,
     NOT has_table_privilege(current_user,'public.schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE') AS ledger_readonly,
     has_table_privilege(current_user,'public.schema_migrations','INSERT') AS ledger_insert,
     has_table_privilege(current_user,'public.schema_migrations','UPDATE') AS ledger_update,
     has_table_privilege(current_user,'public.schema_migrations','DELETE') AS ledger_delete,
     has_table_privilege(current_user,'public.schema_migrations','TRUNCATE') AS ledger_truncate,
     EXISTS(SELECT 1 FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
       WHERE c.oid='public.schema_migrations'::regclass AND a.grantee=0
        AND a.privilege_type IN ('INSERT','UPDATE','DELETE','TRUNCATE')) AS public_ledger_write,
     EXISTS(SELECT 1 FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
       WHERE c.oid='public.schema_migrations'::regclass AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname=current_user)
        AND a.privilege_type IN ('INSERT','UPDATE','DELETE','TRUNCATE')) AS direct_ledger_write,
     EXISTS(SELECT 1 FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname=current_user)) AS has_memberships,
     EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime' AND rolcanlogin
       AND NOT(rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolinherit)) AS worker_role_ready,
     has_table_privilege(current_user,'public.schema_migrations','SELECT') AS ledger_readable`)).rows[0];

   const staffSignIn=await inspectStaffSignIn(client);
   const ledger=(await client.query('SELECT name FROM public.schema_migrations ORDER BY name COLLATE "C"')).rows.map(r=>r.name);
   const prefix=ledger.length<=reviewedProductionLedger.length&&ledger.every((name,i)=>name===reviewedProductionLedger[i]);
   let reviewedBaseline=false;
   if(prefix) {
    try {vercelProductionMigrationPlan(reviewedProductionLedger,ledger);reviewedBaseline=true;}
    catch { /* Report an unreviewed baseline without disclosing connection data. */ }
   }
   console.log(JSON.stringify({...checks,staffSignIn,ledgerCount:ledger.length,latest:ledger.slice(-4),
    matchesCandidatePrefix:prefix,atOrAfterReviewedBaseline:reviewedBaseline,candidateCount:reviewedProductionLedger.length,
    pendingCount:prefix?reviewedProductionLedger.length-ledger.length:null}));
   if(!staffSignIn.ready)throw new Error('PREFLIGHT_STAFF_SIGN_IN');
   if(!prefix)throw new Error('PREFLIGHT_LEDGER_DIVERGENCE');
   if(!reviewedBaseline)throw new Error('PREFLIGHT_BASELINE');
   if(!checks.expected_database||!checks.expected_runtime||!checks.restricted||!checks.nonowner||!checks.no_schema_create||!checks.ledger_readonly||!checks.ledger_readable||checks.has_memberships||!checks.worker_role_ready)throw new Error('PREFLIGHT_PRIVILEGES');
   await client.query('ROLLBACK');
  }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}
  finally{client.release();}
 }finally{await pool.end();}
}
main().catch(error=>{console.error('Read-only preflight failed:',error.code||(/^PREFLIGHT_/.test(error.message)?error.message:'CONFIG_OR_CONNECTION'));process.exitCode=1;});

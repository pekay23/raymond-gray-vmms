import assert from 'node:assert/strict';
// Call only after validating the exact production baseline and ownership in a transaction.
export async function prepareReleasePrivileges(c,identity){
   if(!identity.ledger_readonly){
    await c.query('REVOKE INSERT, UPDATE, DELETE ON public.schema_migrations FROM vmms_cf_runtime');
   }
   if(identity.vehicle_table_update){
    await c.query('REVOKE UPDATE ON public.vehicles FROM vmms_cf_runtime');
    await c.query('GRANT UPDATE (registration,make,model,variant,powertrain) ON public.vehicles TO vmms_cf_runtime');
   }
   await c.query('GRANT EXECUTE ON FUNCTION public.lock_vehicle_operation_grant(text),public.lock_vehicle_payroll_grant(text),public.lock_vehicle_payroll_approve_grant() TO vmms_cf_runtime');
   const verified=await c.query(`SELECT has_table_privilege('vmms_cf_runtime','public.schema_migrations','SELECT')
     AND NOT has_table_privilege('vmms_cf_runtime','public.schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE')
     AND NOT has_table_privilege('vmms_cf_runtime','public.vehicles','UPDATE')
     AND NOT has_column_privilege('vmms_cf_runtime','public.vehicles','vin','UPDATE')
     AND NOT has_column_privilege('vmms_cf_runtime','public.vehicles','customer_id','UPDATE')
     AND has_column_privilege('vmms_cf_runtime','public.vehicles','registration','UPDATE')
     AND has_function_privilege('vmms_cf_runtime','public.lock_vehicle_operation_grant(text)','EXECUTE')
     AND has_function_privilege('vmms_cf_runtime','public.lock_vehicle_payroll_grant(text)','EXECUTE')
     AND has_function_privilege('vmms_cf_runtime','public.lock_vehicle_payroll_approve_grant()','EXECUTE') AS safe`);
   assert.equal(verified.rows[0].safe,true,'Post-correction privileges');
}

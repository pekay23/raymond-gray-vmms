import type {Pool, PoolClient} from 'pg';
import {reviewedProductionLedger} from './reviewed-production-ledger.js';

/** One read-only statement. The Vercel function must never serve a partial upgrade. */
export async function verifyVercelProductionSchema(
  db: Pick<Pool | PoolClient, 'query'>,
  database = 'raymond_gray_vmms',
) {
  const result = await db.query(`SELECT current_database()=$2 AS database,
    current_user='vmms_runtime' AS runtime,
    NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND
      (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole)) AS restricted,
    NOT EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='public' AND tableowner=current_user) AS nonowner,
    NOT has_schema_privilege(current_user,'public','CREATE') AS no_schema_create,
    NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname=current_user)) AS no_memberships,
    (SELECT count(*)=4 AND bool_and(c.relrowsecurity AND c.relforcerowsecurity
      AND has_table_privilege(current_user,c.oid,'SELECT') AND has_table_privilege(current_user,c.oid,'INSERT')
      AND NOT has_table_privilege(current_user,c.oid,'UPDATE,DELETE,TRUNCATE'))
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname IN ('work_order_technical_scope_reviews','work_order_g2_decisions',
        'vehicle_post_release_inspections','hv_responsibility_assignments')) AS scoped_decisions,
    has_function_privilege(current_user,'public.lock_g2_grant(text,uuid,uuid,integer)','EXECUTE') AND
      has_function_privilege(current_user,'public.lock_g2_qualification(uuid,text)','EXECUTE') AND
      has_function_privilege(current_user,'public.lock_g2_technical_review_grant()','EXECUTE') AS gate_functions,
    has_table_privilege(current_user,'public.schema_migrations','SELECT') AND
      NOT has_table_privilege(current_user,'public.schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE') AS ledger_readonly,
    (SELECT array_agg(name::text ORDER BY name COLLATE "C") FROM public.schema_migrations)=$1::text[] AS exact_ledger`,
    [reviewedProductionLedger, database]);
  if (!result.rows[0] || !Object.values(result.rows[0]).every(value => value === true)) {
    throw new Error('Production schema or runtime privileges do not match the reviewed release.');
  }
}

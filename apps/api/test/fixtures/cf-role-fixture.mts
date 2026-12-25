import assert from 'node:assert/strict';
import type pg from 'pg';
const grantQuery="SELECT format('GRANT %s ON %s %I.%I TO vmms_cf_runtime;',a.privilege_type,CASE c.relkind WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END,n.nspname,c.relname) AS statement,a.is_grantable,a.privilege_type FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(c.relacl) a WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S','f') AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime') UNION ALL SELECT format('GRANT %s (%I) ON TABLE %I.%I TO vmms_cf_runtime;',a.privilege_type,att.attname,n.nspname,c.relname),a.is_grantable,a.privilege_type FROM pg_attribute att JOIN pg_class c ON c.oid=att.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(att.attacl) a WHERE n.nspname='public' AND NOT att.attisdropped AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime') UNION ALL SELECT format('GRANT %s ON FUNCTION %I.%I(%s) TO vmms_cf_runtime;',a.privilege_type,n.nspname,p.proname,pg_get_function_identity_arguments(p.oid)),a.is_grantable,a.privilege_type FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace CROSS JOIN LATERAL aclexplode(p.proacl) a WHERE n.nspname='public' AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime') UNION ALL SELECT format('GRANT %s ON SCHEMA %I TO vmms_cf_runtime;',a.privilege_type,n.nspname),a.is_grantable,a.privilege_type FROM pg_namespace n CROSS JOIN LATERAL aclexplode(n.nspacl) a WHERE n.nspname='public' AND a.grantee=(SELECT oid FROM pg_roles WHERE rolname='vmms_runtime') ORDER BY statement";
export async function prepareRestrictedCfFixture(admin:pg.Pool,runtime:pg.Pool) {
 const rows=(await admin.query(grantQuery)).rows;
 const statements=[...new Set(rows.map(row=>row.statement as string))];assert.equal(statements.length,464);
 const expected=(await import('node:fs/promises')).readFile(new URL('./acl-delta-output.sql',import.meta.url),'utf8');const delta=(await expected).split('\n').filter(x=>x.startsWith('GRANT '));assert.equal(delta.length,220);assert.ok(delta.every(x=>statements.includes(x)));
 for(const row of rows) {
  assert.equal(row.is_grantable,false);assert.ok(['SELECT','INSERT','UPDATE','DELETE','USAGE','EXECUTE','REFERENCES'].includes(row.privilege_type));
  assert.ok(!/password_hash|TRUNCATE|GRANT OPTION|ON ALL|TO PUBLIC|CREATE ON SCHEMA|ALTER ROLE/i.test(row.statement));
 }
 for(const stmt of statements)await admin.query(stmt);
 const role=(await runtime.query("SELECT current_user AS role,rolsuper,rolbypassrls,rolcreatedb,rolcreaterole,rolinherit FROM pg_roles WHERE rolname=current_user")).rows[0];
 assert.deepEqual(role,{role:'vmms_cf_runtime',rolsuper:false,rolbypassrls:false,rolcreatedb:false,rolcreaterole:false,rolinherit:false});
 assert.equal((await runtime.query("SELECT count(*)::int AS n FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname=current_user)")).rows[0].n,0);
 const rights=(await runtime.query("SELECT has_schema_privilege(current_user,'public','CREATE') AS create,has_column_privilege(current_user,'public.staff_users','password_hash','SELECT') AS hash,has_table_privilege(current_user,'public.staff_users','TRUNCATE') AS trunc")).rows[0];
 assert.deepEqual(rights,{create:false,hash:false,trunc:false});
 await assert.rejects(runtime.query('SELECT password_hash FROM public.staff_users LIMIT 1'),/permission denied/);
 await assert.rejects(runtime.query('TRUNCATE public.staff_users'),/permission denied/);
 console.log('Actual restricted vmms_cf_runtime with 464 exact candidate ACL statements verified for synthetic workflow');
}

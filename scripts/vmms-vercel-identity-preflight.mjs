// Catalog inspection only. No login transactions, sessions or attempt counters are created.
const staffFunctions = [
  'public.expire_oidc_login_transactions()',
  'public.create_oidc_login_transaction(text,text,text,text,text,text)',
  'public.cancel_oidc_login_transaction(text,text)',
  'public.consume_oidc_login_transaction(text,text)',
  'public.cleanup_oidc_logout_state()',
  'public.resolve_active_staff_identity(text,text)',
  'public.create_staff_session(text,uuid,text,text,text,text,timestamptz)',
  'public.current_staff_session(text)',
  'public.current_staff_session_sites(text)',
  'public.revoke_staff_session(text)',
  'public.staff_session_has_recent_mfa(text,uuid)',
];

export async function inspectStaffSignIn(client) {
  const functions = (await client.query(`SELECT signature,
    coalesce(has_function_privilege(current_user,to_regprocedure(signature),'EXECUTE'),false) AS executable
    FROM unnest($1::text[]) AS s(signature)`, [staffFunctions])).rows;
  const table = (await client.query(`SELECT
    to_regclass('public.login_attempts') IS NOT NULL AS attempts_present,
    coalesce(has_table_privilege(current_user,to_regclass('public.login_attempts'),'SELECT'),false) AS attempts_read,
    coalesce(has_table_privilege(current_user,to_regclass('public.login_attempts'),'INSERT'),false) AS attempts_insert,
    coalesce(has_table_privilege(current_user,to_regclass('public.login_attempts'),'UPDATE'),false) AS attempts_update,
    coalesce(has_table_privilege(current_user,to_regclass('public.login_attempts'),'DELETE'),false) AS attempts_delete,
    coalesce((SELECT NOT relrowsecurity FROM pg_class WHERE oid=to_regclass('public.login_attempts')),false) AS attempts_no_rls`)).rows[0];
  return { ready: Object.values(table).every(Boolean) && functions.every(row => row.executable),
    table, unavailableFunctions: functions.filter(row => !row.executable).map(row => row.signature) };
}

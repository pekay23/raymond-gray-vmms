-- Isolated synthetic UI proof retirement only. Revoke the exact reviewed grants.
-- The owner creates the dedicated NOINHERIT
-- login separately through protected credential custody. Never run on production.
-- Preserve the pre-existing owner membership and its grantor/options exactly.
CREATE TEMP TABLE ui_proof_owner_membership_before ON COMMIT DROP AS
 SELECT roleid,member,grantor,admin_option,inherit_option,set_option FROM pg_auth_members
 WHERE roleid='vmms_identity_function_owner'::regrole AND member=current_user::regrole;
DO $proof$
DECLARE
  t text; col record; f record; privilege text;
  target constant text := 'vmms_staff_ui_proof_worker';
  tables constant text[] := ARRAY[
    'schema_migrations','staff_users','sites','memberships','staff_role_profiles',
    'staff_role_placements','staff_role_placement_history','aggregate_roots',
    'domain_events','outbox','command_receipts','sensitive_read_events','login_attempts',
    'staff_account_provisioning_requests','staff_invitation_actions'
  ];
  functions constant text[] := ARRAY[
    'resolve_active_staff_identity','active_staff_user','create_staff_session',
    'revoke_staff_session','current_staff_session','current_staff_session_sites',
    'create_oidc_login_transaction','cancel_oidc_login_transaction','expire_oidc_login_transactions',
    'consume_oidc_login_transaction','oidc_login_is_revoked','record_staff_session_mfa',
    'staff_session_has_recent_mfa','bind_staff_session_realm_version','current_staff_session_realm_context',
    'process_scoped_oidc_revocation','process_oidc_logout','lock_membership','current_staff_site_access',
    'change_staff_site_access','invalidate_staff_site_role_access','enqueue_staff_invitation_action',
    'activate_verified_staff_account','create_oidc_rp_logout_transaction','cancel_oidc_rp_logout_transaction',
    'consume_oidc_rp_logout_transaction','expire_oidc_rp_logout_transactions'
  ];
BEGIN
  IF current_database()<>'raymond_gray_vmms_employee_stage' OR current_user<>'vmms_staging_owner'
    OR NOT EXISTS(SELECT 1 FROM public.schema_migrations WHERE name='404_staff_role_access_reauthentication.sql')
    OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=target AND NOT rolcanlogin
      AND NOT(rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication OR rolinherit))
    OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname=target))
    OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_runtime')
  THEN RAISE EXCEPTION 'Isolated synthetic UI role and ledger required'; END IF;
  EXECUTE format('REVOKE USAGE ON SCHEMA public FROM %I',target);
  -- Copy only the reviewed staff tables' existing runtime column permissions.
  -- Password hashes and write privileges on the migration ledger are excluded.
  FOREACH t IN ARRAY tables LOOP
    IF to_regclass(format('public.%I',t)) IS NULL THEN RAISE EXCEPTION 'Missing proof table %',t; END IF;
    FOR col IN SELECT a.attname FROM pg_attribute a
      WHERE a.attrelid=to_regclass(format('public.%I',t)) AND a.attnum>0 AND NOT a.attisdropped
        AND a.attname<>'password_hash'
    LOOP
      FOREACH privilege IN ARRAY ARRAY['SELECT','INSERT','UPDATE'] LOOP
        IF (t<>'schema_migrations' OR privilege='SELECT')
          AND has_column_privilege('vmms_runtime',format('public.%I',t),col.attname,privilege) THEN
          EXECUTE format('REVOKE %s (%I) ON TABLE public.%I FROM %I',privilege,col.attname,t,target);
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
  FOR f IN SELECT p.oid,p.oid::regprocedure AS signature FROM pg_proc p
    JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=ANY(functions) AND p.proowner<>
      'vmms_identity_function_owner'::regrole
  LOOP
    IF NOT has_function_privilege('vmms_runtime',f.oid,'EXECUTE') THEN
      RAISE EXCEPTION 'Reference runtime lacks function permission %',f.signature;
    END IF;
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %I',f.signature,target);
  END LOOP;
END
$proof$;

-- The identity owner grants or revokes only the enumerated functions. The
-- temporary role switch follows the existing migration ownership pattern.
GRANT vmms_identity_function_owner TO CURRENT_USER;
SET LOCAL ROLE vmms_identity_function_owner;
DO $identity$
DECLARE
  f record;
  functions constant text[] := ARRAY[
    'resolve_active_staff_identity','active_staff_user','create_staff_session',
    'revoke_staff_session','current_staff_session','current_staff_session_sites',
    'create_oidc_login_transaction','cancel_oidc_login_transaction','expire_oidc_login_transactions',
    'consume_oidc_login_transaction','oidc_login_is_revoked','record_staff_session_mfa',
    'staff_session_has_recent_mfa','bind_staff_session_realm_version','current_staff_session_realm_context',
    'process_scoped_oidc_revocation','process_oidc_logout','lock_membership','current_staff_site_access',
    'change_staff_site_access','invalidate_staff_site_role_access','enqueue_staff_invitation_action',
    'activate_verified_staff_account','create_oidc_rp_logout_transaction','cancel_oidc_rp_logout_transaction',
    'consume_oidc_rp_logout_transaction','expire_oidc_rp_logout_transactions'
  ];
BEGIN
  FOR f IN SELECT p.oid,p.oid::regprocedure AS signature FROM pg_proc p
    JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname=ANY(functions)
      AND p.proowner='vmms_identity_function_owner'::regrole
  LOOP
    IF NOT has_function_privilege('vmms_runtime',f.oid,'EXECUTE') THEN
      RAISE EXCEPTION 'Reference runtime lacks function permission %',f.signature;
    END IF;
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %I',f.signature,'vmms_staff_ui_proof_worker');
  END LOOP;
END $identity$;
SET LOCAL ROLE NONE;
REVOKE vmms_identity_function_owner FROM CURRENT_USER;
DO $membership$
BEGIN
 IF EXISTS (
  (SELECT roleid,member,grantor,admin_option,inherit_option,set_option FROM pg_auth_members
   WHERE roleid='vmms_identity_function_owner'::regrole AND member=current_user::regrole
   EXCEPT SELECT * FROM ui_proof_owner_membership_before)
  UNION ALL
  (SELECT * FROM ui_proof_owner_membership_before EXCEPT
   SELECT roleid,member,grantor,admin_option,inherit_option,set_option FROM pg_auth_members
   WHERE roleid='vmms_identity_function_owner'::regrole AND member=current_user::regrole)
 ) THEN RAISE EXCEPTION 'Identity owner membership changed'; END IF;
END $membership$;

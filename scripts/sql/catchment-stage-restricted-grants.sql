-- Isolated synthetic database only. Apply after reviewed migrations 403 and 404.
-- Does not assign any operational, financial, safety or policy authority.
DO $$ BEGIN
 IF current_database()<>'raymond_gray_vmms_employee_stage'
    OR current_user='vmms_employee_stage_worker'
    OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_employee_stage_worker'
      AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication)
    OR pg_has_role('vmms_employee_stage_worker','vmms_runtime','member')
    OR NOT EXISTS(SELECT 1 FROM public.schema_migrations WHERE name='404_staff_role_access_reauthentication.sql')
 THEN RAISE EXCEPTION 'Synthetic staging boundary required'; END IF;
END $$;
GRANT SELECT ON public.catchment_v2_identity_links,public.catchment_customer_accounts,
 public.evidence_records,public.catchment_account_revocations,public.catchment_v2_requests,
 public.service_catchment_cases,public.service_catchment_quotes,public.catchment_v2_deliveries,
 public.catchment_v2_quote_bindings,public.service_catchment_safety_reviews,public.work_orders,
 public.staff_qualifications,public.holds,public.work_order_hold_resolutions,
 public.ev_assessment_cases,public.ev_assessment_revisions,public.service_catchment_proposals,
 public.service_catchment_decisions,public.command_receipts
 TO vmms_employee_stage_worker;
GRANT SELECT(id,active) ON public.staff_users TO vmms_employee_stage_worker;
GRANT SELECT(site_id,user_id,active) ON public.memberships TO vmms_employee_stage_worker;
GRANT INSERT ON public.aggregate_roots,public.service_requests,public.catchment_v2_requests,
 public.catchment_v2_deliveries,public.domain_events,public.command_receipts,public.outbox,
 public.sensitive_read_events TO vmms_employee_stage_worker;
GRANT EXECUTE ON FUNCTION public.lock_membership(uuid,uuid),public.lock_catchment_grant(text),
 public.lock_vehicle_operation_grant(text) TO vmms_employee_stage_worker;
-- A one-shot account-wide budget bounds even authenticated retries.
CREATE TABLE public.catchment_stage_call_budget (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 used integer NOT NULL DEFAULT 0 CHECK(used BETWEEN 0 AND 20)
);
INSERT INTO public.catchment_stage_call_budget(singleton) VALUES(true);
REVOKE ALL ON public.catchment_stage_call_budget FROM PUBLIC,vmms_employee_stage_worker;
CREATE FUNCTION public.claim_catchment_stage_call() RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF current_database()<>'raymond_gray_vmms_employee_stage' OR session_user<>'vmms_employee_stage_worker'
 THEN RETURN false; END IF;
 UPDATE public.catchment_stage_call_budget SET used=used+1 WHERE singleton AND used<20;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.claim_catchment_stage_call() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_catchment_stage_call() TO vmms_employee_stage_worker;
-- The invoice route still fails closed at the independent finance grant check.
-- No invoice table, role, authority grant, update, delete or schema creation rights are granted.

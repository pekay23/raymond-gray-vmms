-- Temporary isolated staging guard. No application role receives table access.
DO $guard$ BEGIN
 IF current_database()<>'raymond_gray_vmms_employee_stage' OR current_user<>'vmms_staging_owner'
  OR NOT EXISTS(SELECT 1 FROM public.schema_migrations WHERE name='404_staff_role_access_reauthentication.sql')
  OR NOT pg_has_role('vmms_employee_stage_worker','vmms_staff_account_worker','MEMBER')
  OR to_regprocedure('public.staff_ui_proof_queue_guard()') IS NOT NULL
 THEN RAISE EXCEPTION 'Isolated staging owner and unused guard required'; END IF;
END $guard$;
CREATE FUNCTION public.staff_ui_proof_queue_guard() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $body$
BEGIN
 IF current_database()<>'raymond_gray_vmms_employee_stage' OR session_user<>'vmms_employee_stage_worker'
  OR NOT pg_has_role(session_user,'vmms_staff_account_worker','MEMBER')
 THEN RAISE EXCEPTION 'Restricted synthetic worker required' USING ERRCODE='42501'; END IF;
 -- Keep eligibility stable until the caller commits. Refuse to touch any other
 -- site's pending work, including a concurrent insertion or expired lease.
 LOCK TABLE public.staff_account_provisioning_requests,public.staff_invitation_actions,
  public.staff_verified_enrollments IN SHARE ROW EXCLUSIVE MODE NOWAIT;
 IF EXISTS(SELECT 1 FROM public.staff_account_provisioning_requests r
   WHERE (r.state IN ('queued','provisioning','invitation-issued'))
    AND (r.organisation_id<>'c02b4b5b-8b6f-4a31-8c09-1c81a9b90011'
     OR r.site_id<>'c02b4b5b-8b6f-4a31-8c09-1c81a9b90012'
     OR lower(r.email)<>'vmms-ui-proof-switch-20261231@example.test'))
 OR EXISTS(SELECT 1 FROM public.staff_invitation_actions a
   JOIN public.staff_account_provisioning_requests r ON r.id=a.request_id
   WHERE a.state IN ('queued','processing')
    AND (a.organisation_id<>'c02b4b5b-8b6f-4a31-8c09-1c81a9b90011'
      OR a.site_id<>'c02b4b5b-8b6f-4a31-8c09-1c81a9b90012'
      OR lower(r.email)<>'vmms-ui-proof-switch-20261231@example.test'))
 THEN RAISE EXCEPTION 'Unexpected staging queue work' USING ERRCODE='42501'; END IF;
END $body$;
REVOKE ALL ON FUNCTION public.staff_ui_proof_queue_guard() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.staff_ui_proof_queue_guard() TO vmms_employee_stage_worker;

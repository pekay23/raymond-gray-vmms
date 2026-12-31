DO $guard$ BEGIN
 IF current_database()<>'raymond_gray_vmms_employee_stage' OR current_user<>'vmms_staging_owner'
 THEN RAISE EXCEPTION 'Isolated staging owner required'; END IF;
END $guard$;
DROP FUNCTION public.staff_ui_proof_queue_guard();

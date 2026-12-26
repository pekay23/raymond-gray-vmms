CREATE OR REPLACE FUNCTION public.lock_vehicle_operation_grant(capability_name text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE selected public.staff_authority_grants;
BEGIN
  IF capability_name NOT IN ('platform.booking.intake','platform.booking.tracking','partner.claim.review','partner.claim.settle','partner.agreement.approve','partner.manager.assign','platform.transfer.review','finance.report.read','finance.invoice.read','finance.policy.approve','finance.source.propose','finance.source.approve',
    'invoice.check','invoice.issue','payment.allocate','receipt.issue','schedule.reservation.create',
    'payment.verify','ev.assessment.draft','ev.assessment.issue') THEN
    RAISE EXCEPTION 'Unsupported vehicle operation capability';
  END IF;
  SELECT g.* INTO selected FROM public.staff_authority_grants g
    WHERE g.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
      AND g.site_id=nullif(current_setting('app.site_id',true),'')::uuid
      AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
      AND g.capability=capability_name
    ORDER BY g.grant_revision DESC,g.id LIMIT 1 FOR SHARE;
  IF NOT FOUND OR selected.revoked_at IS NOT NULL OR selected.valid_from>clock_timestamp()
     OR (selected.valid_until IS NOT NULL AND selected.valid_until<=clock_timestamp()) THEN
    RETURN NULL;
  END IF;
  RETURN to_jsonb(selected);
END $$;
REVOKE ALL ON FUNCTION public.lock_vehicle_operation_grant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_vehicle_operation_grant(text) TO vmms_runtime;


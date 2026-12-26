CREATE FUNCTION public.lock_partner_claim_agreement(agreement uuid, require_manager boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE a public.partner_claim_agreements; m public.partner_claim_managers;
BEGIN
 SELECT * INTO a FROM public.partner_claim_agreements
 WHERE organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND id=agreement FOR SHARE;
 IF NOT FOUND OR a.revoked_at IS NOT NULL OR a.effective_from>clock_timestamp()
 OR (a.effective_until IS NOT NULL AND a.effective_until<=clock_timestamp()) THEN RETURN NULL; END IF;
 IF require_manager THEN
  SELECT * INTO m FROM public.partner_claim_managers
   WHERE organisation_id=a.organisation_id AND site_id=a.site_id AND agreement_id=a.id
   AND staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid FOR SHARE;
  IF NOT FOUND OR m.revoked_at IS NOT NULL OR m.effective_from>clock_timestamp()
  OR (m.effective_until IS NOT NULL AND m.effective_until<=clock_timestamp()) THEN RETURN NULL; END IF;
 END IF;
 RETURN to_jsonb(a);
END $$;
REVOKE ALL ON FUNCTION public.lock_partner_claim_agreement(uuid,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_partner_claim_agreement(uuid,boolean) TO vmms_runtime;

-- Extend public tariff access to a separately granted Vehicle Services identity. No grants or rates are seeded.
CREATE OR REPLACE FUNCTION public.lock_vehicle_rate_grant(cap text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE g public.staff_authority_grants;
BEGIN
 IF cap NOT IN ('finance.rate-card.prepare','finance.rate-card.approve','finance.rate-card.read','platform.pricing.read','vehicle-services.pricing.read') THEN RAISE EXCEPTION 'Unsupported rate capability'; END IF;
 SELECT a.* INTO g FROM public.staff_authority_grants a WHERE a.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND a.site_id=nullif(current_setting('app.site_id',true),'')::uuid AND a.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
 AND a.capability=cap ORDER BY a.grant_revision DESC,a.id LIMIT 1 FOR SHARE;
 IF NOT FOUND OR g.revoked_at IS NOT NULL OR g.valid_from>clock_timestamp() OR (g.valid_until IS NOT NULL AND g.valid_until<=clock_timestamp()) THEN RETURN NULL; END IF;
 RETURN to_jsonb(g);
END $$;
REVOKE ALL ON FUNCTION public.lock_vehicle_rate_grant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_vehicle_rate_grant(text) TO vmms_runtime;
CREATE OR REPLACE FUNCTION public.vehicle_rate_access(public_only boolean) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM (SELECT DISTINCT ON(capability) capability,revoked_at,valid_from,valid_until
 FROM public.staff_authority_grants WHERE organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
 AND (capability IN ('finance.rate-card.prepare','finance.rate-card.approve','finance.rate-card.read') OR (public_only AND capability IN ('platform.pricing.read','vehicle-services.pricing.read')))
 ORDER BY capability,grant_revision DESC,id) g WHERE revoked_at IS NULL AND valid_from<=now() AND (valid_until IS NULL OR valid_until>now()))
$$;
REVOKE ALL ON FUNCTION public.vehicle_rate_access(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vehicle_rate_access(boolean) TO vmms_runtime;

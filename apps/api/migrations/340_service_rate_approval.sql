CREATE FUNCTION public.lock_vehicle_rate_grant(cap text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE g public.staff_authority_grants;
BEGIN
 IF cap NOT IN ('finance.rate-card.prepare','finance.rate-card.approve','finance.rate-card.read','platform.pricing.read') THEN RAISE EXCEPTION 'Unsupported rate capability'; END IF;
 SELECT a.* INTO g FROM public.staff_authority_grants a WHERE a.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND a.site_id=nullif(current_setting('app.site_id',true),'')::uuid AND a.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
 AND a.capability=cap ORDER BY a.grant_revision DESC,a.id LIMIT 1 FOR SHARE;
 IF NOT FOUND OR g.revoked_at IS NOT NULL OR g.valid_from>clock_timestamp() OR (g.valid_until IS NOT NULL AND g.valid_until<=clock_timestamp()) THEN RETURN NULL; END IF;
 RETURN to_jsonb(g);
END $$;
REVOKE ALL ON FUNCTION public.lock_vehicle_rate_grant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_vehicle_rate_grant(text) TO vmms_runtime;
CREATE FUNCTION public.vehicle_rate_access(public_only boolean) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM (SELECT DISTINCT ON(capability) capability,revoked_at,valid_from,valid_until
 FROM public.staff_authority_grants WHERE organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
 AND (capability IN ('finance.rate-card.prepare','finance.rate-card.approve','finance.rate-card.read') OR (public_only AND capability='platform.pricing.read'))
 ORDER BY capability,grant_revision DESC,id) g WHERE revoked_at IS NULL AND valid_from<=now() AND (valid_until IS NULL OR valid_until>now()))
$$;
REVOKE ALL ON FUNCTION public.vehicle_rate_access(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vehicle_rate_access(boolean) TO vmms_runtime;
CREATE TABLE public.vehicle_rate_proposals (
 id uuid PRIMARY KEY,organisation_id uuid NOT NULL,site_id uuid NOT NULL,payload jsonb NOT NULL,
 proposed_by uuid NOT NULL REFERENCES public.staff_users(id),command_id uuid NOT NULL,
 UNIQUE(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,proposed_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE public.vehicle_rate_decisions (
 organisation_id uuid NOT NULL,site_id uuid NOT NULL,proposal_id uuid NOT NULL,approved boolean NOT NULL,public_visible boolean NOT NULL,
 decided_by uuid NOT NULL REFERENCES public.staff_users(id),grant_id uuid NOT NULL,command_id uuid NOT NULL,
 PRIMARY KEY(organisation_id,site_id,proposal_id),
 FOREIGN KEY(organisation_id,site_id,proposal_id) REFERENCES public.vehicle_rate_proposals(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,decided_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['vehicle_rate_proposals','vehicle_rate_decisions'] LOOP
 EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY rate_scope ON public.%I USING (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid AND public.vehicle_rate_access(false)) WITH CHECK (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid AND public.vehicle_rate_access(false))',t);
 EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.reject_vehicle_billing_history_change()',t);
 EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
 EXECUTE format('GRANT SELECT,INSERT ON public.%I TO vmms_runtime',t);
 END LOOP;
END $$;
CREATE POLICY rate_controller_read ON public.service_rate_card_versions FOR SELECT USING
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND public.vehicle_rate_access(true));
CREATE POLICY rate_controller_insert ON public.service_rate_card_versions FOR INSERT WITH CHECK
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND state='approved' AND approved_by=nullif(current_setting('app.actor_id',true),'')::uuid AND public.vehicle_rate_access(false));
GRANT INSERT ON public.service_rate_card_versions TO vmms_runtime;
CREATE POLICY public_rate_decisions ON public.vehicle_rate_decisions FOR SELECT USING
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND approved AND public_visible AND public.vehicle_rate_access(true));

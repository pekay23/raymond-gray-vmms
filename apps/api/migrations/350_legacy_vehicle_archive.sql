-- Historical snapshots are evidence of prior records, never operational or financial approvals.
CREATE FUNCTION public.lock_legacy_vehicle_grant(cap text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE g public.staff_authority_grants;
BEGIN
 IF cap NOT IN ('legacy.vehicle.import','legacy.vehicle.read','legacy.vehicle.review') THEN RAISE EXCEPTION 'Unsupported capability'; END IF;
 SELECT a.* INTO g FROM public.staff_authority_grants a
 WHERE a.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND a.site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND a.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid AND a.capability=cap
 ORDER BY a.grant_revision DESC,a.id LIMIT 1 FOR SHARE;
 IF NOT FOUND OR g.revoked_at IS NOT NULL OR g.valid_from>clock_timestamp() OR (g.valid_until IS NOT NULL AND g.valid_until<=clock_timestamp()) THEN RETURN NULL; END IF;
 RETURN to_jsonb(g);
END $$;
REVOKE ALL ON FUNCTION public.lock_legacy_vehicle_grant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_legacy_vehicle_grant(text) TO vmms_runtime;
CREATE FUNCTION public.legacy_vehicle_access() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM (SELECT DISTINCT ON(capability) capability,revoked_at,valid_from,valid_until
 FROM public.staff_authority_grants WHERE organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
 AND capability IN ('legacy.vehicle.import','legacy.vehicle.read','legacy.vehicle.review')
 ORDER BY capability,grant_revision DESC,id) g WHERE revoked_at IS NULL AND valid_from<=now() AND (valid_until IS NULL OR valid_until>now()))
$$;
REVOKE ALL ON FUNCTION public.legacy_vehicle_access() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.legacy_vehicle_access() TO vmms_runtime;
CREATE TABLE public.legacy_vehicle_snapshots (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL,
 source_id text NOT NULL CHECK(length(source_id) BETWEEN 1 AND 160),
 booking_reference text NOT NULL CHECK(length(booking_reference) BETWEEN 1 AND 160),
 digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'), snapshot jsonb NOT NULL,
 imported_by uuid NOT NULL REFERENCES public.staff_users(id), command_id uuid NOT NULL,
 imported_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organisation_id,site_id,id), UNIQUE(organisation_id,site_id,source_id),
 UNIQUE(organisation_id,site_id,booking_reference),
 FOREIGN KEY(organisation_id,site_id) REFERENCES public.sites(organisation_id,id),
 FOREIGN KEY(organisation_id,site_id,imported_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE public.legacy_vehicle_reviews (
 organisation_id uuid NOT NULL,site_id uuid NOT NULL,snapshot_id uuid NOT NULL,revision integer NOT NULL CHECK(revision>0),
 request_id uuid, outcome text NOT NULL CHECK(outcome IN ('linked','unmatched')),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 reviewed_by uuid NOT NULL REFERENCES public.staff_users(id),command_id uuid NOT NULL,
 reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organisation_id,site_id,snapshot_id,revision),
 CHECK((outcome='linked')=(request_id IS NOT NULL)),
 FOREIGN KEY(organisation_id,site_id,snapshot_id) REFERENCES public.legacy_vehicle_snapshots(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,request_id) REFERENCES public.service_requests(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,reviewed_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['legacy_vehicle_snapshots','legacy_vehicle_reviews'] LOOP
 EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY legacy_scope ON public.%I USING (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid AND public.legacy_vehicle_access()) WITH CHECK (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid AND public.legacy_vehicle_access())',t);
 EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.reject_vehicle_billing_history_change()',t);
 EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
 EXECUTE format('GRANT SELECT,INSERT ON public.%I TO vmms_runtime',t);
 END LOOP;
END $$;

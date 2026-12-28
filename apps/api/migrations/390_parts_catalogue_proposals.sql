-- Local proposal evidence only. No fitment, stock, purchasing or grant activation.
CREATE FUNCTION public.lock_parts_catalogue_grant(cap text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE g public.staff_authority_grants;
BEGIN
 IF cap NOT IN ('parts.catalogue-proposal.prepare','parts.catalogue-proposal.read') THEN
  RAISE EXCEPTION 'Unsupported catalogue capability';
 END IF;
 SELECT a.* INTO g FROM public.staff_authority_grants a
 WHERE a.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND a.site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND a.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
 AND a.capability=cap ORDER BY a.grant_revision DESC,a.id LIMIT 1 FOR SHARE;
 IF NOT FOUND OR g.revoked_at IS NOT NULL OR g.valid_from>clock_timestamp()
 OR (g.valid_until IS NOT NULL AND g.valid_until<=clock_timestamp()) THEN RETURN NULL; END IF;
 RETURN to_jsonb(g);
END $$;
REVOKE ALL ON FUNCTION public.lock_parts_catalogue_grant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_parts_catalogue_grant(text) TO vmms_runtime;
CREATE TABLE public.parts_catalogue_proposal_revisions (
 organisation_id uuid NOT NULL, site_id uuid NOT NULL, proposal_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0), manufacturer_part_number text NOT NULL
 CHECK(length(btrim(manufacturer_part_number)) BETWEEN 1 AND 120),
 description text NOT NULL CHECK(length(btrim(description)) BETWEEN 2 AND 500),
 variant_claims jsonb NOT NULL CHECK(jsonb_typeof(variant_claims)='array'),
 source_reference text NOT NULL CHECK(length(btrim(source_reference)) BETWEEN 1 AND 500),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 5 AND 1500),
 proposed_by uuid NOT NULL REFERENCES public.staff_users(id),
 grant_id uuid NOT NULL, grant_revision integer NOT NULL CHECK(grant_revision>0),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organisation_id,site_id,proposal_id,revision),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id) REFERENCES public.sites(organisation_id,id)
);
ALTER TABLE public.parts_catalogue_proposal_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.parts_catalogue_proposal_revisions FORCE ROW LEVEL SECURITY;
CREATE POLICY site_scope ON public.parts_catalogue_proposal_revisions
 USING(organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
 WITH CHECK(organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
REVOKE ALL ON public.parts_catalogue_proposal_revisions FROM PUBLIC;
GRANT SELECT,INSERT ON public.parts_catalogue_proposal_revisions TO vmms_runtime;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON public.parts_catalogue_proposal_revisions
 FOR EACH ROW EXECUTE FUNCTION public.reject_work_order_task_work_entry_change();
DO $$ DECLARE prior text; BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT prior FROM pg_constraint
 WHERE conrelid='public.sensitive_read_events'::regclass AND conname='sensitive_read_events_action_check';
 ALTER TABLE public.sensitive_read_events DROP CONSTRAINT sensitive_read_events_action_check;
 EXECUTE 'ALTER TABLE public.sensitive_read_events ADD CONSTRAINT sensitive_read_events_action_check CHECK ('||
 prior||' OR action = ''parts-catalogue-read-prepared'')';
END $$;

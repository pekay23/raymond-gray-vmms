-- Site nominations route HV reviews. They never confer technical authority.
CREATE TABLE public.hv_responsibility_assignments (
 id uuid PRIMARY KEY,
 organisation_id uuid NOT NULL,
 site_id uuid NOT NULL,
 assignment_id uuid NOT NULL,
 staff_user_id uuid NOT NULL REFERENCES public.staff_users(id),
 responsibility text NOT NULL CHECK (responsibility IN ('assessor','permit-issuer','independent-reviewer','supervisor')),
 revision integer NOT NULL CHECK (revision>0),
 state text NOT NULL CHECK (state IN ('nominated','withdrawn')),
 scope_reference text NOT NULL CHECK (length(btrim(scope_reference)) BETWEEN 1 AND 500),
 reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
 assigned_by uuid NOT NULL REFERENCES public.staff_users(id),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE (organisation_id,site_id,staff_user_id,responsibility,revision),
 FOREIGN KEY (organisation_id,site_id) REFERENCES public.sites(organisation_id,id),
 FOREIGN KEY (organisation_id,site_id,assignment_id) REFERENCES public.aggregate_roots(organisation_id,site_id,id)
);
ALTER TABLE public.hv_responsibility_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hv_responsibility_assignments FORCE ROW LEVEL SECURITY;
CREATE POLICY hv_responsibility_scope ON public.hv_responsibility_assignments
 USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
 WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
    AND assigned_by=nullif(current_setting('app.actor_id',true),'')::uuid);
REVOKE ALL ON public.hv_responsibility_assignments FROM PUBLIC;
GRANT SELECT,INSERT ON public.hv_responsibility_assignments TO vmms_runtime;
CREATE FUNCTION public.reject_hv_responsibility_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 RAISE EXCEPTION 'HV responsibility history is immutable' USING ERRCODE='42501';
END $$;
REVOKE ALL ON FUNCTION public.reject_hv_responsibility_mutation() FROM PUBLIC;
CREATE TRIGGER hv_responsibility_immutable BEFORE UPDATE OR DELETE ON public.hv_responsibility_assignments
 FOR EACH ROW EXECUTE FUNCTION public.reject_hv_responsibility_mutation();
DO $$ DECLARE prior text; BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT prior FROM pg_constraint
 WHERE conrelid='public.sensitive_read_events'::regclass AND conname='sensitive_read_events_action_check';
 ALTER TABLE public.sensitive_read_events DROP CONSTRAINT sensitive_read_events_action_check;
 EXECUTE 'ALTER TABLE public.sensitive_read_events ADD CONSTRAINT sensitive_read_events_action_check CHECK ('||
  prior||' OR action = ''hv-responsibilities-read-prepared'')';
END $$;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') THEN
  GRANT SELECT,INSERT ON public.hv_responsibility_assignments TO vmms_cf_runtime;
 END IF;
END $$;

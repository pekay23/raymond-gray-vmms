CREATE POLICY ev_case_insert ON public.ev_assessment_cases FOR INSERT WITH CHECK (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
);
GRANT INSERT ON public.ev_assessment_cases TO vmms_runtime;

CREATE TABLE public.ev_assessment_artifacts (
  organisation_id uuid NOT NULL, site_id uuid NOT NULL, case_id uuid NOT NULL, revision integer NOT NULL,
  pdf bytea NOT NULL CHECK (octet_length(pdf) BETWEEN 1 AND 8388608),
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  signature bytea NOT NULL CHECK (octet_length(signature)=64),
  key_id text NOT NULL CHECK (key_id ~ '^[a-f0-9]{64}$'),
  public_key_pem text NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY(organisation_id,site_id,case_id,revision),
  FOREIGN KEY(organisation_id,site_id,case_id,revision)
    REFERENCES public.ev_assessment_revisions(organisation_id,site_id,case_id,revision)
);
ALTER TABLE public.ev_assessment_artifacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ev_assessment_artifacts FORCE ROW LEVEL SECURITY;
CREATE POLICY ev_artifact_read ON public.ev_assessment_artifacts FOR SELECT USING (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  AND EXISTS(SELECT 1 FROM public.ev_assessment_cases c WHERE c.organisation_id=ev_assessment_artifacts.organisation_id
    AND c.site_id=ev_assessment_artifacts.site_id AND c.id=ev_assessment_artifacts.case_id)
);
CREATE POLICY ev_artifact_insert ON public.ev_assessment_artifacts FOR INSERT WITH CHECK (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
);
CREATE TRIGGER ev_artifacts_immutable BEFORE UPDATE OR DELETE ON public.ev_assessment_artifacts
  FOR EACH ROW EXECUTE FUNCTION public.reject_ev_assessment_history_change();
REVOKE ALL ON public.ev_assessment_artifacts FROM PUBLIC;
GRANT SELECT,INSERT ON public.ev_assessment_artifacts TO vmms_runtime;

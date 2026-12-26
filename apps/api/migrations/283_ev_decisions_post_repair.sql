ALTER TABLE public.ev_assessment_insurer_decisions
  ADD COLUMN evidence_id uuid, ADD COLUMN recorder_grant_id uuid, ADD COLUMN recorder_grant_revision integer,
  ADD CONSTRAINT ev_decision_evidence_fk FOREIGN KEY(organisation_id,site_id,evidence_id)
    REFERENCES public.evidence_records(organisation_id,site_id,id),
  ADD CONSTRAINT ev_decision_grant_fk FOREIGN KEY(organisation_id,site_id,recorder_grant_id)
    REFERENCES public.staff_authority_grants(organisation_id,site_id,id);
CREATE POLICY ev_insurer_decision_insert ON public.ev_assessment_insurer_decisions FOR INSERT WITH CHECK (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
);
GRANT INSERT ON public.ev_assessment_insurer_decisions TO vmms_runtime;
CREATE TABLE public.ev_post_repair_reports (
  organisation_id uuid NOT NULL,site_id uuid NOT NULL,case_id uuid NOT NULL,revision integer NOT NULL CHECK(revision>0),
  assessment_revision integer NOT NULL,repair_order_id uuid NOT NULL,release_id uuid NOT NULL,
  issued_by uuid NOT NULL REFERENCES public.staff_users(id),command_id uuid NOT NULL,
  details jsonb NOT NULL CHECK(jsonb_typeof(details)='object'),reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
  pdf bytea NOT NULL CHECK(octet_length(pdf) BETWEEN 1 AND 8388608),
  sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),signature bytea NOT NULL CHECK(octet_length(signature)=64),
  key_id text NOT NULL CHECK(key_id ~ '^[a-f0-9]{64}$'),public_key_pem text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(organisation_id,site_id,case_id,revision),
  FOREIGN KEY(organisation_id,site_id,case_id,assessment_revision)
    REFERENCES public.ev_assessment_revisions(organisation_id,site_id,case_id,revision),
  FOREIGN KEY(organisation_id,site_id,repair_order_id,release_id)
    REFERENCES public.vehicle_technical_release_decisions(organisation_id,site_id,work_order_id,id),
  FOREIGN KEY(organisation_id,site_id,issued_by,command_id)
    REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE public.ev_post_repair_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ev_post_repair_reports FORCE ROW LEVEL SECURITY;
CREATE POLICY ev_post_repair_read ON public.ev_post_repair_reports FOR SELECT USING (
  EXISTS(SELECT 1 FROM public.ev_assessment_cases c WHERE c.organisation_id=ev_post_repair_reports.organisation_id
    AND c.site_id=ev_post_repair_reports.site_id AND c.id=ev_post_repair_reports.case_id)
);
CREATE POLICY ev_post_repair_insert ON public.ev_post_repair_reports FOR INSERT WITH CHECK (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
);
CREATE TRIGGER ev_post_repair_immutable BEFORE UPDATE OR DELETE ON public.ev_post_repair_reports
  FOR EACH ROW EXECUTE FUNCTION public.reject_ev_assessment_history_change();
REVOKE ALL ON public.ev_post_repair_reports FROM PUBLIC;
GRANT SELECT,INSERT ON public.ev_post_repair_reports TO vmms_runtime;

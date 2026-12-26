CREATE TABLE public.ev_report_shares (
  id uuid PRIMARY KEY,organisation_id uuid NOT NULL,site_id uuid NOT NULL,case_id uuid NOT NULL,revision integer NOT NULL,
  recipient_reference text NOT NULL CHECK(length(btrim(recipient_reference)) BETWEEN 1 AND 500),
  evidence_id uuid NOT NULL,shared_by uuid NOT NULL REFERENCES public.staff_users(id),command_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(organisation_id,site_id,id),
  FOREIGN KEY(organisation_id,site_id,case_id,revision) REFERENCES public.ev_assessment_revisions(organisation_id,site_id,case_id,revision),
  FOREIGN KEY(organisation_id,site_id,evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id),
  FOREIGN KEY(organisation_id,site_id,shared_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id)
    DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE public.ev_report_supersession_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organisation_id uuid NOT NULL,site_id uuid NOT NULL,share_id uuid NOT NULL,
  case_id uuid NOT NULL,new_revision integer NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(organisation_id,site_id,share_id,new_revision),
  FOREIGN KEY(organisation_id,site_id,share_id) REFERENCES public.ev_report_shares(organisation_id,site_id,id),
  FOREIGN KEY(organisation_id,site_id,case_id,new_revision) REFERENCES public.ev_assessment_revisions(organisation_id,site_id,case_id,revision)
);
CREATE TABLE public.ev_report_notice_acknowledgements (
  organisation_id uuid NOT NULL,site_id uuid NOT NULL,notice_id uuid NOT NULL REFERENCES public.ev_report_supersession_notices(id),
  actor_id uuid NOT NULL REFERENCES public.staff_users(id),evidence_id uuid NOT NULL,command_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(organisation_id,site_id,notice_id),
  FOREIGN KEY(organisation_id,site_id,evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id),
  FOREIGN KEY(organisation_id,site_id,actor_id,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id)
    DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE public.ev_report_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ev_report_shares FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ev_report_supersession_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ev_report_supersession_notices FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ev_report_notice_acknowledgements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ev_report_notice_acknowledgements FORCE ROW LEVEL SECURITY;
CREATE POLICY ev_share_scope ON public.ev_report_shares USING (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  AND EXISTS(SELECT 1 FROM public.ev_assessment_cases c WHERE c.organisation_id=ev_report_shares.organisation_id AND c.site_id=ev_report_shares.site_id AND c.id=ev_report_shares.case_id)
) WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
CREATE POLICY ev_notice_scope ON public.ev_report_supersession_notices USING (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  AND EXISTS(SELECT 1 FROM public.ev_assessment_cases c WHERE c.organisation_id=ev_report_supersession_notices.organisation_id AND c.site_id=ev_report_supersession_notices.site_id AND c.id=ev_report_supersession_notices.case_id)
) WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
CREATE POLICY ev_notice_ack_scope ON public.ev_report_notice_acknowledgements USING (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  AND EXISTS(SELECT 1 FROM public.ev_report_supersession_notices n WHERE n.organisation_id=ev_report_notice_acknowledgements.organisation_id AND n.site_id=ev_report_notice_acknowledgements.site_id AND n.id=ev_report_notice_acknowledgements.notice_id)
) WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
CREATE TRIGGER ev_shares_immutable BEFORE UPDATE OR DELETE ON public.ev_report_shares FOR EACH ROW EXECUTE FUNCTION public.reject_ev_assessment_history_change();
CREATE TRIGGER ev_notices_immutable BEFORE UPDATE OR DELETE ON public.ev_report_supersession_notices FOR EACH ROW EXECUTE FUNCTION public.reject_ev_assessment_history_change();
CREATE TRIGGER ev_notice_ack_immutable BEFORE UPDATE OR DELETE ON public.ev_report_notice_acknowledgements FOR EACH ROW EXECUTE FUNCTION public.reject_ev_assessment_history_change();
REVOKE ALL ON public.ev_report_shares,public.ev_report_supersession_notices,public.ev_report_notice_acknowledgements FROM PUBLIC;
GRANT SELECT,INSERT ON public.ev_report_shares,public.ev_report_supersession_notices,public.ev_report_notice_acknowledgements TO vmms_runtime;

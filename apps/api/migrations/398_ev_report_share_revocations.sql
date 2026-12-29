-- Preserve the original disclosure. Revocation records only change future system-controlled use.
ALTER TABLE public.ev_report_shares ADD CONSTRAINT ev_share_case_identity
  UNIQUE (organisation_id,site_id,case_id,id);
-- The migration connection owns the existing share constraint. The new table
-- is created under a dedicated non-login, non-bypass owner with temporary
-- DDL/reference privileges, then those privileges and the usable membership
-- are removed. PostgreSQL may retain an admin-only creator membership.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vmms_ev_share_history_owner') THEN
    CREATE ROLE vmms_ev_share_history_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vmms_ev_share_history_owner'
    AND NOT rolcanlogin AND NOT(rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolbypassrls)) THEN
    RAISE EXCEPTION 'Unexpected EV share history owner privileges';
  END IF;
END $$;
GRANT vmms_ev_share_history_owner TO CURRENT_USER;
GRANT CREATE ON SCHEMA public TO vmms_ev_share_history_owner;
GRANT REFERENCES ON public.ev_report_shares,public.evidence_records,public.staff_users,public.command_receipts
  TO vmms_ev_share_history_owner;
GRANT EXECUTE ON FUNCTION public.reject_ev_assessment_history_change() TO vmms_ev_share_history_owner;
SET LOCAL ROLE vmms_ev_share_history_owner;
CREATE TABLE public.ev_report_share_revocations (
  organisation_id uuid NOT NULL, site_id uuid NOT NULL, case_id uuid NOT NULL, share_id uuid NOT NULL,
  evidence_id uuid NOT NULL, revoked_by uuid NOT NULL REFERENCES public.staff_users(id), command_id uuid NOT NULL,
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organisation_id,site_id,share_id),
  FOREIGN KEY (organisation_id,site_id,case_id,share_id)
    REFERENCES public.ev_report_shares(organisation_id,site_id,case_id,id),
  FOREIGN KEY (organisation_id,site_id,evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,revoked_by,command_id)
    REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE public.ev_report_share_revocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ev_report_share_revocations FORCE ROW LEVEL SECURITY;
CREATE POLICY ev_revocation_scope ON public.ev_report_share_revocations USING (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  AND EXISTS(SELECT 1 FROM public.ev_assessment_cases c WHERE c.organisation_id=ev_report_share_revocations.organisation_id
    AND c.site_id=ev_report_share_revocations.site_id AND c.id=ev_report_share_revocations.case_id)
) WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
CREATE TRIGGER ev_revocations_immutable BEFORE UPDATE OR DELETE ON public.ev_report_share_revocations
  FOR EACH ROW EXECUTE FUNCTION public.reject_ev_assessment_history_change();
REVOKE ALL ON public.ev_report_share_revocations FROM PUBLIC;
GRANT SELECT,INSERT ON public.ev_report_share_revocations TO vmms_runtime;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') THEN
    GRANT SELECT,INSERT ON public.ev_report_share_revocations TO vmms_cf_runtime;
  END IF;
END $$;

SET LOCAL ROLE NONE;
REVOKE EXECUTE ON FUNCTION public.reject_ev_assessment_history_change() FROM vmms_ev_share_history_owner;
REVOKE REFERENCES ON public.ev_report_shares,public.evidence_records,public.staff_users,public.command_receipts
  FROM vmms_ev_share_history_owner;
REVOKE CREATE ON SCHEMA public FROM vmms_ev_share_history_owner;
REVOKE vmms_ev_share_history_owner FROM CURRENT_USER;

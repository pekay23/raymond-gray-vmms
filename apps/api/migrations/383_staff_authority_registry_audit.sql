-- Registry writes are restricted to controlled administration. Preserve their
-- provenance even when they occur outside an authenticated application command.
CREATE TABLE public.staff_authority_registry_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  registry text NOT NULL CHECK (registry IN ('authority-grant','qualification')),
  record_id uuid NOT NULL,
  operation text NOT NULL CHECK (operation IN ('INSERT','UPDATE','DELETE')),
  authenticated_actor_id uuid,
  declared_actor_id uuid,
  database_session_user text NOT NULL,
  transaction_id bigint NOT NULL DEFAULT txid_current(),
  previous_state jsonb,
  new_state jsonb,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (organisation_id,site_id) REFERENCES public.sites(organisation_id,id)
);
CREATE INDEX staff_authority_registry_audit_site_time
  ON public.staff_authority_registry_audit(organisation_id,site_id,recorded_at DESC);
ALTER TABLE public.staff_authority_registry_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.staff_authority_registry_audit FROM PUBLIC,vmms_runtime;

CREATE FUNCTION public.audit_staff_authority_registry()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  prior jsonb;
  following jsonb;
  item jsonb;
  actor uuid;
  declared uuid;
BEGIN
  IF TG_OP <> 'INSERT' THEN prior := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN following := to_jsonb(NEW); END IF;
  item := coalesce(following,prior);
  -- The application actor is transaction-scoped. Administrative sessions may
  -- have no application identity, in which case the database principal is kept.
  actor := nullif(current_setting('app.actor_id',true),'')::uuid;
  IF TG_TABLE_NAME = 'staff_authority_grants' THEN
    IF TG_OP = 'INSERT' THEN declared := NEW.granted_by;
    ELSIF TG_OP = 'UPDATE' AND NEW.revoked_by IS DISTINCT FROM OLD.revoked_by THEN declared := NEW.revoked_by;
    END IF;
  ELSE
    IF TG_OP = 'INSERT' THEN declared := NEW.assessed_by;
    ELSIF TG_OP = 'UPDATE' AND NEW.assessed_by IS DISTINCT FROM OLD.assessed_by THEN declared := NEW.assessed_by;
    END IF;
  END IF;
  INSERT INTO public.staff_authority_registry_audit
    (organisation_id,site_id,registry,record_id,operation,authenticated_actor_id,
     declared_actor_id,database_session_user,previous_state,new_state)
  VALUES ((item->>'organisation_id')::uuid,(item->>'site_id')::uuid,
    CASE WHEN TG_TABLE_NAME='staff_authority_grants' THEN 'authority-grant' ELSE 'qualification' END,
    (item->>'id')::uuid,TG_OP,actor,declared,session_user,prior,following);
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.audit_staff_authority_registry() FROM PUBLIC;
CREATE TRIGGER staff_authority_grants_audit
  AFTER INSERT OR UPDATE OR DELETE ON public.staff_authority_grants
  FOR EACH ROW EXECUTE FUNCTION public.audit_staff_authority_registry();
CREATE TRIGGER staff_qualifications_audit
  AFTER INSERT OR UPDATE OR DELETE ON public.staff_qualifications
  FOR EACH ROW EXECUTE FUNCTION public.audit_staff_authority_registry();

CREATE FUNCTION public.reject_staff_authority_audit_change()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'Authority registry audit entries are immutable' USING ERRCODE='42501';
END $$;
REVOKE ALL ON FUNCTION public.reject_staff_authority_audit_change() FROM PUBLIC;
CREATE TRIGGER staff_authority_registry_audit_immutable
  BEFORE UPDATE OR DELETE ON public.staff_authority_registry_audit
  FOR EACH ROW EXECUTE FUNCTION public.reject_staff_authority_audit_change();

-- Staff may view their own employment profile without a cross-staff HR grant.
CREATE POLICY hr_profile_self_read ON public.vehicle_employee_profiles FOR SELECT USING (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  AND staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
);

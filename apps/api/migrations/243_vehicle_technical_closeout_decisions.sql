-- Append-only G3 and G4 decisions. No grants, procedures or decisions are seeded.
CREATE TABLE public.vehicle_technical_completion_decisions (
  id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL, work_order_id uuid NOT NULL,
  policy_id uuid NOT NULL, work_order_version integer NOT NULL CHECK (work_order_version>0),
  signed_by uuid NOT NULL REFERENCES public.staff_users(id),
  sign_grant_id uuid NOT NULL, sign_grant_revision integer NOT NULL CHECK (sign_grant_revision>0),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 2000),
  signed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (organisation_id,site_id,work_order_id,id),
  FOREIGN KEY (organisation_id,site_id,work_order_id) REFERENCES public.work_orders(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,policy_id) REFERENCES public.vehicle_technical_policy_packages(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,sign_grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
CREATE TABLE public.vehicle_technical_release_decisions (
  id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL, work_order_id uuid NOT NULL,
  completion_id uuid NOT NULL, inspection_id uuid,
  policy_id uuid NOT NULL, work_order_version integer NOT NULL CHECK (work_order_version>0),
  released_by uuid NOT NULL REFERENCES public.staff_users(id),
  release_grant_id uuid NOT NULL, release_grant_revision integer NOT NULL CHECK (release_grant_revision>0),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 2000),
  released_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (organisation_id,site_id,work_order_id,id),
  FOREIGN KEY (organisation_id,site_id,work_order_id,completion_id)
    REFERENCES public.vehicle_technical_completion_decisions(organisation_id,site_id,work_order_id,id),
  FOREIGN KEY (organisation_id,site_id,work_order_id,inspection_id)
    REFERENCES public.vehicle_inspection_decisions(organisation_id,site_id,work_order_id,id),
  FOREIGN KEY (organisation_id,site_id,policy_id) REFERENCES public.vehicle_technical_policy_packages(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,release_grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
CREATE UNIQUE INDEX vehicle_completion_once_per_version ON public.vehicle_technical_completion_decisions(organisation_id,site_id,work_order_id,work_order_version);
CREATE UNIQUE INDEX vehicle_release_once_per_work_order ON public.vehicle_technical_release_decisions(organisation_id,site_id,work_order_id);
ALTER TABLE public.vehicle_technical_completion_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_technical_completion_decisions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_technical_release_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_technical_release_decisions FORCE ROW LEVEL SECURITY;
CREATE POLICY vehicle_completion_scope ON public.vehicle_technical_completion_decisions
  USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
  WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
CREATE POLICY vehicle_release_scope ON public.vehicle_technical_release_decisions
  USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
  WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
REVOKE ALL ON public.vehicle_technical_completion_decisions,public.vehicle_technical_release_decisions FROM PUBLIC;
GRANT SELECT,INSERT ON public.vehicle_technical_completion_decisions,public.vehicle_technical_release_decisions TO vmms_runtime;
CREATE FUNCTION public.lock_vehicle_closeout_grant(requested_capability text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE selected public.staff_authority_grants;
BEGIN
  IF requested_capability NOT IN ('work-order.complete-technical','work-order.release-technical') THEN
    RAISE EXCEPTION 'Unsupported closeout capability';
  END IF;
  SELECT g.* INTO selected FROM public.staff_authority_grants g
  WHERE g.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND g.site_id=nullif(current_setting('app.site_id',true),'')::uuid
    AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
    AND g.capability=requested_capability AND g.revoked_at IS NULL
    AND g.valid_from<=clock_timestamp() AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp())
    AND NOT EXISTS (SELECT 1 FROM public.staff_authority_grants newer
      WHERE newer.organisation_id=g.organisation_id AND newer.site_id=g.site_id
        AND newer.staff_user_id=g.staff_user_id AND newer.capability=g.capability
        AND newer.grant_revision>g.grant_revision)
  ORDER BY g.grant_revision DESC,g.id LIMIT 1 FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN to_jsonb(selected);
END
$$;
REVOKE ALL ON FUNCTION public.lock_vehicle_closeout_grant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_vehicle_closeout_grant(text) TO vmms_runtime;
CREATE FUNCTION public.lock_approved_vehicle_closeout_policy(policy_id uuid, requested_class text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE selected public.vehicle_technical_policy_packages;
BEGIN
  SELECT p.* INTO selected FROM public.vehicle_technical_policy_packages p
  WHERE p.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND p.site_id=nullif(current_setting('app.site_id',true),'')::uuid
    AND p.id=policy_id AND p.task_class=requested_class AND p.state='approved'
  FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN to_jsonb(selected);
END
$$;
REVOKE ALL ON FUNCTION public.lock_approved_vehicle_closeout_policy(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_approved_vehicle_closeout_policy(uuid,text) TO vmms_runtime;
CREATE FUNCTION public.lock_current_vehicle_task_qualification(target_user uuid, requested_code text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE selected public.staff_qualifications;
BEGIN
  SELECT q.* INTO selected FROM public.staff_qualifications q
  WHERE q.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND q.site_id=nullif(current_setting('app.site_id',true),'')::uuid
    AND q.staff_user_id=target_user AND q.qualification_code=requested_code
    AND q.state='accepted' AND q.valid_from<=clock_timestamp()
    AND (q.valid_until IS NULL OR q.valid_until>clock_timestamp())
    AND NOT EXISTS (SELECT 1 FROM public.staff_qualifications newer WHERE newer.organisation_id=q.organisation_id
      AND newer.site_id=q.site_id AND newer.staff_user_id=q.staff_user_id
      AND newer.qualification_code=q.qualification_code AND newer.qualification_revision>q.qualification_revision)
  ORDER BY q.qualification_revision DESC,q.id LIMIT 1 FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN to_jsonb(selected);
END
$$;
REVOKE ALL ON FUNCTION public.lock_current_vehicle_task_qualification(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_current_vehicle_task_qualification(uuid,text) TO vmms_runtime;
ALTER TABLE public.vehicle_technical_completion_decisions
  ADD COLUMN qualification_snapshot jsonb NOT NULL CHECK (jsonb_typeof(qualification_snapshot)='array');

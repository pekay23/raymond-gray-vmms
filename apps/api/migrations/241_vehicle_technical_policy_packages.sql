-- Empty, reviewed technical policy packages. No release authority is seeded.
CREATE TABLE public.vehicle_technical_policy_packages (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  aggregate_type text NOT NULL DEFAULT 'vehicle-technical-policy' CHECK (aggregate_type='vehicle-technical-policy'),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  task_class text NOT NULL CHECK (task_class IN ('routine-service','repair','diagnostic','roadside','recovery','inspection','ev-assessment')),
  instruction_revision_id uuid NOT NULL,
  inspection_required boolean NOT NULL,
  required_qualification_code text NOT NULL CHECK (required_qualification_code ~ '^[A-Z0-9][A-Z0-9._-]{1,79}$'),
  inspection_schedule_revision_id uuid,
  evidence_id uuid NOT NULL,
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','approved','withdrawn')),
  created_by uuid NOT NULL REFERENCES public.staff_users(id),
  approved_by uuid REFERENCES public.staff_users(id),
  approved_at timestamptz,
  approver_grant_id uuid,
  approver_grant_revision integer,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (inspection_required=false OR inspection_schedule_revision_id IS NOT NULL),
  CHECK (state<>'approved' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL AND approver_grant_id IS NOT NULL AND approver_grant_revision>0)),
  UNIQUE (organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,id,aggregate_type) REFERENCES public.aggregate_roots(organisation_id,site_id,id,aggregate_type),
  FOREIGN KEY (organisation_id,site_id,instruction_revision_id) REFERENCES public.controlled_document_revisions(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,inspection_schedule_revision_id) REFERENCES public.controlled_document_revisions(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,approver_grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
CREATE UNIQUE INDEX vehicle_technical_policy_one_approved_class
  ON public.vehicle_technical_policy_packages(organisation_id,site_id,task_class)
  WHERE state='approved';
ALTER TABLE public.vehicle_technical_policy_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_technical_policy_packages FORCE ROW LEVEL SECURITY;
CREATE POLICY vehicle_technical_policy_scope ON public.vehicle_technical_policy_packages
  USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
  WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
REVOKE ALL ON public.vehicle_technical_policy_packages FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE (state,version,approved_by,approved_at,approver_grant_id,approver_grant_revision) ON public.vehicle_technical_policy_packages TO vmms_runtime;
CREATE FUNCTION public.lock_vehicle_technical_policy_grant(requested_capability text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE selected public.staff_authority_grants;
BEGIN
  IF requested_capability NOT IN ('technical.policy.draft','technical.policy.approve') THEN
    RAISE EXCEPTION 'Unsupported technical policy capability';
  END IF;
  SELECT g.* INTO selected FROM public.staff_authority_grants g
  WHERE g.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND g.site_id=nullif(current_setting('app.site_id',true),'')::uuid
    AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
    AND g.capability=requested_capability
    AND g.revoked_at IS NULL AND g.valid_from<=clock_timestamp()
    AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp())
    AND NOT EXISTS (SELECT 1 FROM public.staff_authority_grants newer
      WHERE newer.organisation_id=g.organisation_id AND newer.site_id=g.site_id
        AND newer.staff_user_id=g.staff_user_id AND newer.capability=g.capability
        AND newer.grant_revision>g.grant_revision)
  ORDER BY g.grant_revision DESC,g.id LIMIT 1 FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN to_jsonb(selected);
END
$$;
REVOKE ALL ON FUNCTION public.lock_vehicle_technical_policy_grant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_vehicle_technical_policy_grant(text) TO vmms_runtime;
CREATE FUNCTION public.lock_effective_vehicle_policy_document(revision_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE selected_id uuid;
BEGIN
  SELECT id INTO selected_id FROM public.controlled_document_revisions
  WHERE organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
    AND id=revision_id AND status='effective'
    AND effective_from<=clock_timestamp()
    AND (effective_until IS NULL OR effective_until>clock_timestamp())
  FOR SHARE;
  RETURN selected_id IS NOT NULL;
END
$$;
REVOKE ALL ON FUNCTION public.lock_effective_vehicle_policy_document(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_effective_vehicle_policy_document(uuid) TO vmms_runtime;

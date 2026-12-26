-- Inspection decisions are append-only. No decision or permission is seeded.
CREATE TABLE public.vehicle_inspection_decisions (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  work_order_id uuid NOT NULL,
  policy_id uuid NOT NULL,
  work_order_version integer NOT NULL CHECK (work_order_version>0),
  outcome text NOT NULL CHECK (outcome IN ('passed','failed','not-tested','inconclusive')),
  evidence_id uuid NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 2000),
  inspector_id uuid NOT NULL REFERENCES public.staff_users(id),
  inspector_grant_id uuid NOT NULL,
  inspector_grant_revision integer NOT NULL CHECK (inspector_grant_revision>0),
  decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (organisation_id,site_id,work_order_id,id),
  FOREIGN KEY (organisation_id,site_id,work_order_id) REFERENCES public.work_orders(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,policy_id) REFERENCES public.vehicle_technical_policy_packages(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,inspector_grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
CREATE UNIQUE INDEX vehicle_inspection_one_decision_per_version
  ON public.vehicle_inspection_decisions(organisation_id,site_id,work_order_id,work_order_version);
ALTER TABLE public.vehicle_inspection_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_inspection_decisions FORCE ROW LEVEL SECURITY;
CREATE POLICY vehicle_inspection_scope ON public.vehicle_inspection_decisions
  USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
  WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
REVOKE ALL ON public.vehicle_inspection_decisions FROM PUBLIC;
GRANT SELECT,INSERT ON public.vehicle_inspection_decisions TO vmms_runtime;
CREATE FUNCTION public.lock_vehicle_inspection_grant() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE selected public.staff_authority_grants;
BEGIN
  SELECT g.* INTO selected FROM public.staff_authority_grants g
  WHERE g.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND g.site_id=nullif(current_setting('app.site_id',true),'')::uuid
    AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
    AND g.capability='work-order.inspect-independent'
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
REVOKE ALL ON FUNCTION public.lock_vehicle_inspection_grant() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_vehicle_inspection_grant() TO vmms_runtime;
CREATE FUNCTION public.lock_approved_vehicle_inspection_policy(policy_id uuid, requested_class text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE selected public.vehicle_technical_policy_packages;
BEGIN
  SELECT p.* INTO selected FROM public.vehicle_technical_policy_packages p
  WHERE p.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND p.site_id=nullif(current_setting('app.site_id',true),'')::uuid
    AND p.id=policy_id AND p.task_class=requested_class
    AND p.state='approved' AND p.inspection_required
  FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN to_jsonb(selected);
END
$$;
REVOKE ALL ON FUNCTION public.lock_approved_vehicle_inspection_policy(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_approved_vehicle_inspection_policy(uuid,text) TO vmms_runtime;

-- A separate controlled Head inspection list is required for new repair dispatches.
ALTER TABLE public.vehicle_technical_policy_packages ADD COLUMN head_inspection_revision_id uuid;
ALTER TABLE public.vehicle_technical_policy_packages ADD CONSTRAINT vehicle_policy_head_document_fk
 FOREIGN KEY (organisation_id,site_id,head_inspection_revision_id)
 REFERENCES public.controlled_document_revisions(organisation_id,site_id,id);
ALTER TABLE public.vehicle_technical_release_decisions ADD COLUMN collection_zone_reference text
 CHECK (collection_zone_reference IS NULL OR length(btrim(collection_zone_reference)) BETWEEN 1 AND 200);
CREATE TABLE public.vehicle_post_release_inspections (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL, work_order_id uuid NOT NULL,
 release_id uuid NOT NULL, policy_id uuid NOT NULL, instruction_revision_id uuid NOT NULL,
 work_order_version integer NOT NULL CHECK(work_order_version>0),
 outcome text NOT NULL CHECK(outcome IN ('passed','failed','inconclusive')),
 evidence_id uuid NOT NULL, actor_id uuid NOT NULL REFERENCES public.staff_users(id),
 grant_id uuid NOT NULL, grant_revision integer NOT NULL CHECK(grant_revision>0),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 2000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organisation_id,site_id,work_order_id,work_order_version),
 FOREIGN KEY(organisation_id,site_id,work_order_id,release_id) REFERENCES public.vehicle_technical_release_decisions(organisation_id,site_id,work_order_id,id),
 FOREIGN KEY(organisation_id,site_id,policy_id) REFERENCES public.vehicle_technical_policy_packages(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,instruction_revision_id) REFERENCES public.controlled_document_revisions(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
ALTER TABLE public.vehicle_post_release_inspections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_post_release_inspections FORCE ROW LEVEL SECURITY;
CREATE POLICY post_release_scope ON public.vehicle_post_release_inspections
 USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
 WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND actor_id=nullif(current_setting('app.actor_id',true),'')::uuid);
REVOKE ALL ON public.vehicle_post_release_inspections FROM PUBLIC;
GRANT SELECT,INSERT ON public.vehicle_post_release_inspections TO vmms_runtime;
-- Mirror the reviewed capabilities for installations using the restricted Worker runtime.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') THEN
  GRANT SELECT,INSERT ON public.work_order_technical_scope_reviews,public.work_order_g2_decisions,
   public.vehicle_post_release_inspections,public.vehicle_inspection_decisions,
   public.vehicle_technical_completion_decisions,public.vehicle_technical_release_decisions TO vmms_cf_runtime;
  GRANT SELECT,INSERT,UPDATE(state,version,approved_by,approved_at,approver_grant_id,approver_grant_revision)
   ON public.vehicle_technical_policy_packages TO vmms_cf_runtime;
  GRANT EXECUTE ON FUNCTION public.lock_g2_grant(text,uuid,uuid,integer),
   public.lock_g2_qualification(uuid,text),public.lock_g2_active_staff(uuid),
   public.lock_vehicle_inspection_grant(),public.lock_approved_vehicle_inspection_policy(uuid,text),
   public.lock_vehicle_closeout_grant(text),public.lock_approved_vehicle_closeout_policy(uuid,text),
   public.lock_current_vehicle_task_qualification(uuid,text),public.lock_effective_vehicle_policy_document(uuid)
   TO vmms_cf_runtime;
 END IF;
END $$;

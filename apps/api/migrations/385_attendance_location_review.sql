-- Mobile work takes place at client, pickup and roadside locations as well as
-- offices and workshops. Preserve the declared context for independent review.
ALTER TABLE public.vehicle_attendance_locations
 ADD COLUMN work_context text CHECK(work_context IN ('office','workshop','client','pickup','roadside','other')),
 ADD COLUMN work_reference text CHECK(work_reference IS NULL OR length(trim(work_reference)) BETWEEN 1 AND 200);
CREATE TABLE public.vehicle_attendance_location_reviews (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL, attendance_id uuid NOT NULL,
 reviewer_id uuid NOT NULL REFERENCES public.staff_users(id), grant_id uuid NOT NULL,
 decision text NOT NULL CHECK(decision IN ('verified','unverified')),
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),
 command_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organisation_id,site_id,attendance_id),
 FOREIGN KEY(organisation_id,site_id,attendance_id) REFERENCES public.vehicle_attendance_locations(organisation_id,site_id,attendance_id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,reviewer_id,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE public.vehicle_attendance_location_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_attendance_location_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY location_reviewer_read ON public.vehicle_attendance_locations FOR SELECT USING (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND public.vehicle_hr_can('hr.attendance.review')
);
CREATE POLICY location_review_read ON public.vehicle_attendance_location_reviews FOR SELECT USING (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND (reviewer_id=nullif(current_setting('app.actor_id',true),'')::uuid OR public.vehicle_hr_can('hr.attendance.review'))
);
CREATE POLICY location_review_insert ON public.vehicle_attendance_location_reviews FOR INSERT WITH CHECK (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND reviewer_id=nullif(current_setting('app.actor_id',true),'')::uuid AND public.vehicle_hr_can('hr.attendance.review')
 AND EXISTS(SELECT 1 FROM public.vehicle_attendance_locations l WHERE l.organisation_id=vehicle_attendance_location_reviews.organisation_id
 AND l.site_id=vehicle_attendance_location_reviews.site_id AND l.attendance_id=vehicle_attendance_location_reviews.attendance_id
 AND l.subject_id<>vehicle_attendance_location_reviews.reviewer_id)
);
CREATE TRIGGER location_review_immutable BEFORE UPDATE OR DELETE ON public.vehicle_attendance_location_reviews
 FOR EACH ROW EXECUTE FUNCTION public.reject_vehicle_billing_history_change();
REVOKE ALL ON public.vehicle_attendance_location_reviews FROM PUBLIC;
GRANT SELECT,INSERT ON public.vehicle_attendance_location_reviews TO vmms_runtime;

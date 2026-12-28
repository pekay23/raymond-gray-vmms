-- Optional device location supplied with an explicit attendance consent.
-- This is evidence of a device reading, not proof of physical presence.
CREATE TABLE public.vehicle_attendance_locations (
 organisation_id uuid NOT NULL, site_id uuid NOT NULL, attendance_id uuid NOT NULL,
 subject_id uuid NOT NULL REFERENCES public.staff_users(id),
 latitude double precision NOT NULL CHECK(latitude BETWEEN -90 AND 90),
 longitude double precision NOT NULL CHECK(longitude BETWEEN -180 AND 180),
 accuracy_metres double precision NOT NULL CHECK(accuracy_metres > 0 AND accuracy_metres <= 100000),
 consent_version text NOT NULL CHECK(consent_version='attendance-location-v1'),
 received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organisation_id,site_id,attendance_id),
 FOREIGN KEY(organisation_id,site_id,attendance_id) REFERENCES public.vehicle_attendance_events(organisation_id,site_id,id)
);
ALTER TABLE public.vehicle_attendance_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_attendance_locations FORCE ROW LEVEL SECURITY;
CREATE POLICY attendance_location_self ON public.vehicle_attendance_locations
 USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND subject_id=nullif(current_setting('app.actor_id',true),'')::uuid)
 WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND subject_id=nullif(current_setting('app.actor_id',true),'')::uuid
 AND EXISTS (SELECT 1 FROM public.vehicle_attendance_events e WHERE e.organisation_id=vehicle_attendance_locations.organisation_id
 AND e.site_id=vehicle_attendance_locations.site_id AND e.id=vehicle_attendance_locations.attendance_id
 AND e.subject_id=vehicle_attendance_locations.subject_id AND e.recorded_by=vehicle_attendance_locations.subject_id));
CREATE TRIGGER attendance_location_immutable BEFORE UPDATE OR DELETE ON public.vehicle_attendance_locations
 FOR EACH ROW EXECUTE FUNCTION public.reject_vehicle_billing_history_change();
REVOKE ALL ON public.vehicle_attendance_locations FROM PUBLIC;
GRANT SELECT,INSERT ON public.vehicle_attendance_locations TO vmms_runtime;

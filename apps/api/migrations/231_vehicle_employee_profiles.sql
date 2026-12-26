-- Employee records are separate from staff sign-in and operational role labels.
-- No employee, salary, payroll policy, or grant is seeded.
CREATE TABLE public.vehicle_employee_profiles (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  staff_user_id uuid NOT NULL REFERENCES public.staff_users(id),
  employment_class text NOT NULL CHECK (employment_class IN
    ('permanent','casual','partner-affiliated','independent')),
  employment_start date NOT NULL,
  employment_end date,
  payroll_start date,
  display_job_title text,
  profile_revision integer NOT NULL CHECK (profile_revision>0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (employment_end IS NULL OR employment_end>=employment_start),
  CHECK (payroll_start IS NULL OR payroll_start>=employment_start),
  UNIQUE (organisation_id,site_id,id),
  UNIQUE (organisation_id,site_id,staff_user_id,profile_revision),
  FOREIGN KEY (organisation_id,site_id) REFERENCES public.sites(organisation_id,id)
);
ALTER TABLE public.vehicle_employee_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_employee_profiles FORCE ROW LEVEL SECURITY;
CREATE POLICY vehicle_employee_profile_self ON public.vehicle_employee_profiles
  FOR SELECT USING (
    organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
    AND staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM public.memberships m
      WHERE m.user_id=vehicle_employee_profiles.staff_user_id
        AND m.site_id=vehicle_employee_profiles.site_id AND m.active)
  );
REVOKE ALL ON public.vehicle_employee_profiles FROM PUBLIC;
GRANT SELECT ON public.vehicle_employee_profiles TO vmms_runtime;

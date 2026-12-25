ALTER TABLE public.vehicle_payroll_policy_revisions
  ADD COLUMN IF NOT EXISTS technician_max_total_minor bigint CHECK (technician_max_total_minor>=0),
  ADD COLUMN IF NOT EXISTS manager_max_total_minor bigint CHECK (manager_max_total_minor>=0);

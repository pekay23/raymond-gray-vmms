-- Battery readings belong to the visit, preserving historical measurements.
ALTER TABLE public.work_orders ADD COLUMN soh_percent integer CHECK (soh_percent BETWEEN 0 AND 100);
-- Only descriptive fields may be corrected. VIN and ownership remain immutable.
GRANT UPDATE (registration, make, model, variant, powertrain) ON public.vehicles TO vmms_runtime;

-- The production Worker uses a separate runtime role. Local installations may
-- not provision it. Production migration preflight requires it to exist.
DO $grant$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vmms_cf_runtime') THEN
    GRANT UPDATE (registration, make, model, variant, powertrain) ON public.vehicles TO vmms_cf_runtime;
  END IF;
END
$grant$;

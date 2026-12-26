-- Battery readings belong to the visit, preserving historical measurements.
ALTER TABLE public.work_orders ADD COLUMN soh_percent integer CHECK (soh_percent BETWEEN 0 AND 100);
-- Only descriptive fields may be corrected. VIN and ownership remain immutable.
GRANT UPDATE (registration, make, model, variant, powertrain) ON public.vehicles TO vmms_runtime;

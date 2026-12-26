-- An incident groups distinct visits without changing the one-work-order-per-visit rule.
-- No historical link is inferred and no recovery is booked by this migration.
CREATE TABLE public.vehicle_incidents (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  source_request_id uuid,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id) REFERENCES public.sites(organisation_id,id),
  FOREIGN KEY (organisation_id,site_id,source_request_id)
    REFERENCES public.service_requests(organisation_id,site_id,id)
);
CREATE TABLE public.vehicle_incident_work_orders (
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  incident_id uuid NOT NULL,
  work_order_id uuid NOT NULL,
  activity text NOT NULL CHECK (activity IN ('attendance','recovery','repair','assessment','other')),
  linked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organisation_id,site_id,work_order_id),
  FOREIGN KEY (organisation_id,site_id,incident_id)
    REFERENCES public.vehicle_incidents(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,work_order_id)
    REFERENCES public.work_orders(organisation_id,site_id,id)
);
CREATE TABLE public.vehicle_recovery_requests (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  incident_id uuid NOT NULL,
  requested_by uuid NOT NULL REFERENCES public.staff_users(id),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 2000),
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved','dispatched','completed','cancelled')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (organisation_id,site_id,incident_id,id),
  FOREIGN KEY (organisation_id,site_id,incident_id)
    REFERENCES public.vehicle_incidents(organisation_id,site_id,id)
);
CREATE UNIQUE INDEX vehicle_recovery_one_active_per_incident
  ON public.vehicle_recovery_requests(organisation_id,site_id,incident_id)
  WHERE status IN ('proposed','approved','dispatched');
ALTER TABLE public.vehicle_incidents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_incidents FORCE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_incident_work_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_incident_work_orders FORCE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_recovery_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_recovery_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY vehicle_incidents_scope ON public.vehicle_incidents
  USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
  WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
CREATE POLICY vehicle_incident_work_orders_scope ON public.vehicle_incident_work_orders
  USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
  WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
CREATE POLICY vehicle_recovery_requests_scope ON public.vehicle_recovery_requests
  USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
  WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
REVOKE ALL ON public.vehicle_incidents, public.vehicle_incident_work_orders, public.vehicle_recovery_requests FROM PUBLIC;
GRANT SELECT ON public.vehicle_incidents, public.vehicle_incident_work_orders, public.vehicle_recovery_requests TO vmms_runtime;

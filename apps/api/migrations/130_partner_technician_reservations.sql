-- One signed-in technical identity may hold distinct approved site capacities.
-- A reservation is a scheduling fact, never technical or payment authority.
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE public.technician_people (
  id uuid PRIMARY KEY,
  staff_user_id uuid NOT NULL UNIQUE REFERENCES public.staff_users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE public.technician_affiliations (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  person_id uuid NOT NULL REFERENCES public.technician_people(id),
  capacity text NOT NULL CHECK (capacity IN ('rg-permanent','rg-casual','facility-affiliated','independent')),
  approval_state text NOT NULL CHECK (approval_state IN ('pending','approved','suspended','inactive')),
  effective_from timestamptz NOT NULL,
  effective_until timestamptz,
  approved_by uuid REFERENCES public.staff_users(id),
  approval_reference text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (effective_until IS NULL OR effective_until > effective_from),
  CHECK (approval_state <> 'approved' OR (approved_by IS NOT NULL AND approval_reference IS NOT NULL AND length(btrim(approval_reference)) BETWEEN 1 AND 500)),
  UNIQUE (organisation_id,site_id,id),
  UNIQUE (organisation_id,site_id,id,person_id,capacity),
  FOREIGN KEY (organisation_id,site_id) REFERENCES public.sites(organisation_id,id)
);
CREATE INDEX technician_affiliations_person ON public.technician_affiliations(person_id,organisation_id,site_id);

CREATE TABLE public.technician_reservations (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  person_id uuid NOT NULL REFERENCES public.technician_people(id),
  affiliation_id uuid NOT NULL,
  work_order_id uuid NOT NULL,
  engagement_capacity text NOT NULL CHECK (engagement_capacity IN ('rg-permanent','rg-casual','facility-affiliated','independent')),
  contracting_party_id uuid NOT NULL REFERENCES public.organisations(id),
  payee_kind text NOT NULL CHECK (payee_kind IN ('rg-employee','facility','individual')),
  payee_reference text NOT NULL CHECK (length(btrim(payee_reference)) BETWEEN 1 AND 160),
  reserved_interval tstzrange NOT NULL,
  state text NOT NULL CHECK (state IN ('confirmed','released','cancelled')),
  release_reason text,
  created_by uuid NOT NULL REFERENCES public.staff_users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  released_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  CHECK (NOT isempty(reserved_interval) AND lower_inc(reserved_interval) AND NOT upper_inc(reserved_interval)),
  CHECK (lower(reserved_interval) IS NOT NULL AND upper(reserved_interval) IS NOT NULL),
  CHECK ((state='confirmed' AND release_reason IS NULL AND released_at IS NULL)
    OR (state<>'confirmed' AND released_at IS NOT NULL AND length(btrim(release_reason)) BETWEEN 1 AND 1000)),
  UNIQUE (organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id) REFERENCES public.sites(organisation_id,id),
  FOREIGN KEY (organisation_id,site_id,affiliation_id,person_id,engagement_capacity)
    REFERENCES public.technician_affiliations(organisation_id,site_id,id,person_id,capacity),
  FOREIGN KEY (organisation_id,site_id,work_order_id)
    REFERENCES public.work_orders(organisation_id,site_id,id),
  EXCLUDE USING gist (person_id WITH =, reserved_interval WITH &&) WHERE (state='confirmed')
);

CREATE INDEX technician_reservations_site_work ON public.technician_reservations
  (organisation_id,site_id,work_order_id,created_at DESC);

ALTER TABLE public.technician_affiliations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.technician_affiliations FORCE ROW LEVEL SECURITY;
CREATE POLICY technician_affiliations_site ON public.technician_affiliations
  USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
  WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);

ALTER TABLE public.technician_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.technician_reservations FORCE ROW LEVEL SECURITY;
CREATE POLICY technician_reservations_site ON public.technician_reservations
  USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid)
  WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);

REVOKE ALL ON public.technician_people,public.technician_affiliations,public.technician_reservations FROM PUBLIC;
GRANT SELECT ON public.technician_affiliations TO vmms_runtime;
GRANT SELECT,INSERT,UPDATE ON public.technician_reservations TO vmms_runtime;

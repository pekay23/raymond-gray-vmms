-- Each invitation is pinned to one owner, vehicle, revision and reviewed summary.
CREATE TABLE public.request_continuations (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL, site_id uuid NOT NULL, request_id uuid NOT NULL,
  request_version integer NOT NULL CHECK(request_version > 0),
  owner_account_id uuid NOT NULL, vehicle_id uuid NOT NULL, evidence_id uuid NOT NULL,
  issued_by uuid NOT NULL REFERENCES public.staff_users(id),
  token_digest text NOT NULL UNIQUE CHECK(token_digest ~ '^[a-f0-9]{64}$'),
  customer_summary text NOT NULL CHECK(length(trim(customer_summary)) BETWEEN 1 AND 1000),
  expires_at timestamptz NOT NULL,
  UNIQUE(organisation_id,site_id,request_id,request_version),
  UNIQUE(organisation_id,site_id,id,owner_account_id),
  FOREIGN KEY(organisation_id,site_id,request_id) REFERENCES public.service_requests(organisation_id,site_id,id),
  FOREIGN KEY(organisation_id,vehicle_id) REFERENCES public.vehicles(organisation_id,id),
  FOREIGN KEY(organisation_id,owner_account_id) REFERENCES public.vehicle_owner_accounts(organisation_id,id)
);
-- The immutable owner receipt is also the consumed marker and disclosure audit.
-- A read does not create a staff event, booking, approval or message.
CREATE TABLE public.request_continuation_reads (
  organisation_id uuid NOT NULL, site_id uuid NOT NULL, continuation_id uuid PRIMARY KEY,
  owner_account_id uuid NOT NULL, correlation_id uuid NOT NULL,
  read_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(organisation_id,site_id,continuation_id,owner_account_id)
    REFERENCES public.request_continuations(organisation_id,site_id,id,owner_account_id)
);
ALTER TABLE public.request_continuations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.request_continuations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.request_continuation_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.request_continuation_reads FORCE ROW LEVEL SECURITY;
CREATE POLICY continuation_site ON public.request_continuations
  USING(organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
CREATE POLICY continuation_read_site ON public.request_continuation_reads
  USING(organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
    AND owner_account_id=nullif(current_setting('app.owner_account_id',true),'')::uuid);
REVOKE ALL ON public.request_continuations,public.request_continuation_reads FROM PUBLIC,vmms_runtime;
GRANT SELECT,INSERT ON public.request_continuations,public.request_continuation_reads TO vmms_runtime;

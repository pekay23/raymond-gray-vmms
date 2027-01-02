-- References are independent of the internal UUID. Existing requests get a
-- unique reference only, without inferring their original contact or consent.
ALTER TABLE public.service_requests
  ADD COLUMN public_reference text NOT NULL DEFAULT ('RG-' || upper(gen_random_uuid()::text))
    CHECK (public_reference ~ '^RG-[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$'),
  ADD CONSTRAINT service_request_reference_unique UNIQUE (public_reference);
CREATE TRIGGER service_request_reference_immutable BEFORE UPDATE OF public_reference
  ON public.service_requests FOR EACH ROW WHEN (OLD.public_reference IS DISTINCT FROM NEW.public_reference)
  EXECUTE FUNCTION public.reject_service_request_contact_change();

CREATE TABLE public.customer_enquiries (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  aggregate_type text NOT NULL DEFAULT 'customer-enquiry' CHECK (aggregate_type='customer-enquiry'),
  version integer NOT NULL CHECK (version > 0),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','linked','closed')),
  assigned_to uuid NOT NULL REFERENCES public.staff_users(id),
  next_action text CHECK (length(trim(next_action)) BETWEEN 1 AND 1000),
  callback_due_at timestamptz,
  request_id uuid,
  close_reason text CHECK (length(trim(close_reason)) BETWEEN 1 AND 500),
  UNIQUE (organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,id,aggregate_type)
    REFERENCES public.aggregate_roots(organisation_id,site_id,id,aggregate_type),
  FOREIGN KEY (organisation_id,site_id,request_id)
    REFERENCES public.service_requests(organisation_id,site_id,id),
  CHECK ((status='linked')=(request_id IS NOT NULL)),
  CHECK ((status='closed')=(close_reason IS NOT NULL)),
  CHECK (next_action IS NOT NULL OR callback_due_at IS NULL)
);
CREATE INDEX customer_enquiry_queue ON public.customer_enquiries
  (organisation_id,site_id,status,callback_due_at,id);
CREATE INDEX customer_enquiry_request ON public.customer_enquiries
  (organisation_id,site_id,request_id) WHERE request_id IS NOT NULL;

-- Contact content stays in this protected table. No transcripts in outbox,
-- receipts or general activity feeds. Each channel switch appends a row.
CREATE TABLE public.enquiry_contacts (
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  enquiry_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  channel text NOT NULL CHECK (channel IN ('phone','email','walk-in','whatsapp','web','referral','other')),
  contact_identifier text NOT NULL CHECK (length(trim(contact_identifier)) BETWEEN 1 AND 320),
  message text NOT NULL CHECK (length(trim(message)) BETWEEN 1 AND 4000),
  provider_event_id text CHECK (length(trim(provider_event_id)) BETWEEN 1 AND 300),
  recorded_by uuid NOT NULL REFERENCES public.staff_users(id),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organisation_id,site_id,enquiry_id,version),
  UNIQUE (organisation_id,site_id,channel,provider_event_id),
  FOREIGN KEY (organisation_id,site_id,enquiry_id)
    REFERENCES public.customer_enquiries(organisation_id,site_id,id)
);
CREATE TRIGGER enquiry_contacts_immutable BEFORE UPDATE OR DELETE ON public.enquiry_contacts
  FOR EACH ROW EXECUTE FUNCTION public.reject_service_request_contact_change();

DO $migration$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['customer_enquiries','enquiry_contacts'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
    EXECUTE format($policy$CREATE POLICY enquiry_scope ON public.%I USING (
      organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
      AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
      AND EXISTS (SELECT 1 FROM public.staff_role_placements p JOIN public.staff_role_profiles r
        ON r.code=p.role_code AND r.active
        JOIN public.memberships m ON m.user_id=p.staff_user_id AND m.site_id=p.site_id AND m.active
        WHERE p.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
          AND p.site_id=nullif(current_setting('app.site_id',true),'')::uuid
          AND p.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
          AND p.state='active' AND p.role_code IN
          ('system-administrator','head-service-centre','service-advisor','dispatcher','warranty-customer-support'))
    )$policy$,t);
    EXECUTE format($policy$CREATE POLICY enquiry_write ON public.%I AS RESTRICTIVE FOR INSERT
      WITH CHECK (EXISTS (SELECT 1 FROM public.memberships m WHERE m.user_id=nullif(current_setting('app.actor_id',true),'')::uuid
        AND m.site_id=nullif(current_setting('app.site_id',true),'')::uuid AND m.active AND m.can_write))$policy$,t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, vmms_runtime',t);
    EXECUTE format('GRANT SELECT,INSERT ON public.%I TO vmms_runtime',t);
  END LOOP;
END $migration$;
CREATE POLICY enquiry_update ON public.customer_enquiries AS RESTRICTIVE FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.memberships m WHERE m.user_id=nullif(current_setting('app.actor_id',true),'')::uuid
    AND m.site_id=nullif(current_setting('app.site_id',true),'')::uuid AND m.active AND m.can_write));
CREATE POLICY enquiry_contact_actor ON public.enquiry_contacts AS RESTRICTIVE FOR INSERT
  WITH CHECK (recorded_by=nullif(current_setting('app.actor_id',true),'')::uuid);
GRANT UPDATE (version,status,assigned_to,next_action,callback_due_at,request_id,close_reason)
  ON public.customer_enquiries TO vmms_runtime;

DO $migration$ DECLARE prior text; BEGIN
  SELECT pg_get_expr(conbin,conrelid) INTO STRICT prior FROM pg_constraint
    WHERE conrelid='public.sensitive_read_events'::regclass AND conname='sensitive_read_events_action_check';
  ALTER TABLE public.sensitive_read_events DROP CONSTRAINT sensitive_read_events_action_check;
  EXECUTE 'ALTER TABLE public.sensitive_read_events ADD CONSTRAINT sensitive_read_events_action_check CHECK ('
    ||prior||' OR action=''customer-enquiry-read-prepared'')';
END $migration$;

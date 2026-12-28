CREATE TABLE public.parts_requests (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL, site_id uuid NOT NULL,
  work_order_id uuid NOT NULL, task_id uuid NOT NULL,
  work_plan_revision_id uuid NOT NULL, assignment_revision integer NOT NULL CHECK(assignment_revision>0),
  requested_by uuid NOT NULL REFERENCES public.staff_users(id),
  part_name text NOT NULL CHECK(length(btrim(part_name)) BETWEEN 2 AND 160),
  manufacturer text CHECK(length(btrim(manufacturer)) BETWEEN 1 AND 120),
  part_number text CHECK(length(btrim(part_number)) BETWEEN 1 AND 120),
  specifications text NOT NULL CHECK(length(btrim(specifications)) BETWEEN 5 AND 3000),
  fitment_notes text NOT NULL CHECK(length(btrim(fitment_notes)) BETWEEN 5 AND 1500),
  quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 10000),
  unit text NOT NULL CHECK(unit IN ('piece','set','pack')),
  urgency text NOT NULL CHECK(urgency IN ('normal','urgent')),
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 5 AND 1500),
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  UNIQUE(organisation_id,site_id,id),
  UNIQUE(organisation_id,site_id,id,work_order_id,task_id),
  FOREIGN KEY(organisation_id,site_id,work_order_id,task_id,work_plan_revision_id,assignment_revision)
    REFERENCES public.work_order_task_assignment_revisions(organisation_id,site_id,work_order_id,task_id,work_plan_revision_id,assignment_revision)
);
CREATE TABLE public.parts_request_photos (
  organisation_id uuid NOT NULL, site_id uuid NOT NULL, request_id uuid NOT NULL,
  work_order_id uuid NOT NULL, task_id uuid NOT NULL, evidence_id uuid NOT NULL,
  PRIMARY KEY(organisation_id,site_id,request_id,evidence_id),
  FOREIGN KEY(organisation_id,site_id,request_id,work_order_id,task_id)
    REFERENCES public.parts_requests(organisation_id,site_id,id,work_order_id,task_id),
  FOREIGN KEY(organisation_id,site_id,work_order_id,task_id,evidence_id)
    REFERENCES public.work_order_task_evidence_links(organisation_id,site_id,work_order_id,task_id,evidence_id)
);
CREATE TABLE public.parts_request_updates (
  organisation_id uuid NOT NULL, site_id uuid NOT NULL, request_id uuid NOT NULL,
  revision integer NOT NULL CHECK(revision>1),
  status text NOT NULL CHECK(status IN ('sourcing','backordered','needs-clarification')),
  note text NOT NULL CHECK(length(btrim(note)) BETWEEN 5 AND 1500),
  recorded_by uuid NOT NULL REFERENCES public.staff_users(id),
  recorded_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  PRIMARY KEY(organisation_id,site_id,request_id,revision),
  FOREIGN KEY(organisation_id,site_id,request_id) REFERENCES public.parts_requests(organisation_id,site_id,id)
);
CREATE INDEX parts_requests_order_idx ON public.parts_requests(organisation_id,site_id,work_order_id,created_at DESC);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['parts_requests','parts_request_photos','parts_request_updates'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY site_scope ON public.%I USING (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid) WITH CHECK (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid)',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
  EXECUTE format('GRANT SELECT,INSERT ON public.%I TO vmms_runtime',t);
  EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.reject_work_order_task_work_entry_change()',t);
 END LOOP;
END $$;
DO $$ DECLARE prior text; BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT prior FROM pg_constraint
 WHERE conrelid='public.sensitive_read_events'::regclass AND conname='sensitive_read_events_action_check';
 ALTER TABLE public.sensitive_read_events DROP CONSTRAINT sensitive_read_events_action_check;
 EXECUTE 'ALTER TABLE public.sensitive_read_events ADD CONSTRAINT sensitive_read_events_action_check CHECK ('||
   prior||' OR action = ''parts-requests-read-prepared'')';
END $$;

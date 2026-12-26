DO $$
DECLARE prior text;
BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT prior FROM pg_constraint
 WHERE conrelid='public.sensitive_read_events'::regclass AND conname='sensitive_read_events_action_check';
 ALTER TABLE public.sensitive_read_events DROP CONSTRAINT sensitive_read_events_action_check;
 EXECUTE 'ALTER TABLE public.sensitive_read_events ADD CONSTRAINT sensitive_read_events_action_check CHECK ('
  ||prior||' OR action IN (''vehicle-ledger-read-prepared'',''vehicle-ledger-report-read-prepared''))';
END $$;

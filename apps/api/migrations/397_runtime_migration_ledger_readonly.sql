-- The application reads release state. Only the migration owner may change it.
-- Direct SQL test fixtures do not create a migration ledger. The production
-- migration runner requires it before executing any migration.
DO $$
BEGIN
 IF to_regclass('public.schema_migrations') IS NOT NULL THEN
  REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.schema_migrations FROM vmms_runtime;
  GRANT SELECT ON public.schema_migrations TO vmms_runtime;
 END IF;
END $$;

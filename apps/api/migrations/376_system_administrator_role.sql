-- A broad application role label for a separately approved system administrator.
-- It is intentionally not a grant and does not authorize technical, inspection,
-- release, financial, payroll or governance commands by itself.
INSERT INTO public.staff_role_profiles(code,label,description,assignable_by_head,active)
VALUES ('system-administrator','System Administrator',
  'Provides broad VMMS management and operational visibility; action-time authority grants remain independently required.',
  false,true)
ON CONFLICT (code) DO UPDATE
SET label=EXCLUDED.label, description=EXCLUDED.description,
    assignable_by_head=EXCLUDED.assignable_by_head, active=EXCLUDED.active;

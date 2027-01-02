// Owner-console SQL only. This module never connects to a database or cloud API.
// The caller must independently verify the disabled Worker and exact Hyperdrive
// metadata, approval, fixture state and owner custody before submitting SQL.
import {createHash} from 'node:crypto';
import {localMigrationLedger} from '../apps/api/src/local-migration-ledger.js';
import {migrationChecksums} from '../apps/api/src/migration-checksums.js';

const ledgerDigest=createHash('sha256').update(localMigrationLedger.map(n=>n+':'+migrationChecksums[n]+'\n').join('')).digest('hex');
const role='vmms_staff_ui_proof_worker';
const marker='vmms-ui-proof-bootstrap:061b76af99c70ef5c7d6d860704d33b60ac7a00a';
export type ControlAction='initialize'|'open'|'close'|'check-drained';
export function reusableControlSql(action:ControlAction,operationId:string,minutes=0){
 if(!['initialize','open','close','check-drained'].includes(action)||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(operationId)||
    !Number.isInteger(minutes)||(action==='open'?(minutes<1||minutes>20):minutes!==0))
  throw Error('Invalid control request');
 const initialize=action==='initialize';
 // All interpolated values are fixed constants or validated UUID/integer values.
 return `BEGIN;
SELECT pg_advisory_xact_lock(hashtextextended('vmms-staff-ui-reusable-control-v1',0));
DO $control$
DECLARE r record; prior record; active_connections integer; created boolean:=false;
BEGIN
 IF current_database()<>'raymond_gray_vmms_employee_stage' OR current_user<>'vmms_staging_owner'
 OR (SELECT encode(sha256(convert_to(string_agg(name||':'||coalesce(sha256,'')||E'\\n','' ORDER BY name COLLATE "C"),'UTF8')),'hex')
     FROM public.schema_migrations) IS DISTINCT FROM '${ledgerDigest}'
 THEN RAISE EXCEPTION 'Exact isolated owner and ledger required'; END IF;
 SELECT * INTO r FROM pg_roles WHERE rolname='${role}';
 IF NOT FOUND OR r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls OR r.rolinherit
 OR shobj_description(r.oid,'pg_authid') IS DISTINCT FROM '${marker}'
 OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid)
 OR EXISTS(SELECT 1 FROM pg_auth_members WHERE roleid=r.oid AND
  (member<>(SELECT oid FROM pg_roles WHERE rolname=current_user) OR NOT admin_option OR inherit_option OR set_option))
 THEN RAISE EXCEPTION 'Unexpected restricted role'; END IF;
 IF NOT pg_has_role(current_user,'pg_read_all_stats','USAGE') AND
    NOT (SELECT rolsuper FROM pg_roles WHERE rolname=current_user)
 THEN RAISE EXCEPTION 'Full session visibility required'; END IF;
 SELECT count(*) INTO active_connections FROM pg_stat_activity WHERE usesysid=r.oid;
 ${initialize?`
 IF to_regclass('public.vmms_ui_pilot_control_audit') IS NULL THEN
 IF r.rolcanlogin OR active_connections<>0 THEN RAISE EXCEPTION 'Fresh disabled baseline required'; END IF;
 CREATE TABLE public.vmms_ui_pilot_control_audit(
  operation_id uuid PRIMARY KEY, action text NOT NULL CHECK(action IN ('initialize','open','close','check-drained')),
  duration_minutes integer NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  principal name NOT NULL DEFAULT current_user);
 REVOKE ALL ON public.vmms_ui_pilot_control_audit FROM PUBLIC,${role};
 CREATE TABLE public.vmms_ui_fixture_receipts(operation_id uuid PRIMARY KEY,
  action text NOT NULL CHECK(action IN ('seed','retire')),event_id uuid NOT NULL);
 REVOKE ALL ON public.vmms_ui_fixture_receipts FROM PUBLIC,${role};
 created:=true;
 END IF;
 `:''}
 IF to_regclass('public.vmms_ui_pilot_control_audit') IS NULL THEN RAISE EXCEPTION 'Control baseline absent'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='public.vmms_ui_pilot_control_audit'::regclass
  AND relowner=(SELECT oid FROM pg_roles WHERE rolname=current_user))
 OR has_table_privilege('${role}','public.vmms_ui_pilot_control_audit','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
 THEN RAISE EXCEPTION 'Control audit boundary invalid'; END IF;
 SELECT * INTO prior FROM public.vmms_ui_pilot_control_audit WHERE operation_id='${operationId}';
 IF FOUND THEN
  IF prior.action<>'${action}' OR prior.duration_minutes<>${minutes}
  THEN RAISE EXCEPTION 'Operation conflict'; END IF;
  -- Replays verify current state and never extend an expiry.
  IF ${action==='open'?'NOT r.rolcanlogin OR r.rolvaliduntil IS NULL OR r.rolvaliduntil<=clock_timestamp()':'r.rolcanlogin'}
  THEN RAISE EXCEPTION 'State changed since operation'; END IF;
  RETURN;
 END IF;
 ${initialize?`IF NOT created THEN RAISE EXCEPTION 'Control already initialized'; END IF;`:''}
 ${action==='open'?`
 IF r.rolcanlogin OR active_connections<>0 THEN RAISE EXCEPTION 'Disabled drained role required'; END IF;
 EXECUTE format('ALTER ROLE %I LOGIN VALID UNTIL %L','${role}',clock_timestamp()+make_interval(mins=>${minutes}));
 `:action==='close'?`
 EXECUTE 'ALTER ROLE ${role} NOLOGIN VALID UNTIL ''1970-01-01 00:00:00+00''';
 `:action==='check-drained'?`
 IF r.rolcanlogin OR active_connections<>0 THEN RAISE EXCEPTION 'Role not drained'; END IF;
 `:''}
 INSERT INTO public.vmms_ui_pilot_control_audit(operation_id,action,duration_minutes)
 VALUES('${operationId}','${action}',${minutes});
END $control$;
COMMIT;`;
}

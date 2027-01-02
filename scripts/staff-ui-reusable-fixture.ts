// SQL for a separately authorized staging owner connector. No connection or secrets.
import {createHash} from 'node:crypto';
import {localMigrationLedger} from '../apps/api/src/local-migration-ledger.js';
import {migrationChecksums} from '../apps/api/src/migration-checksums.js';
import {staffUiProof as f} from '../apps/api/src/staff-ui-proof-config.js';
const digest=createHash('sha256').update(localMigrationLedger.map(n=>n+':'+migrationChecksums[n]+'\n').join('')).digest('hex');
const org='c02b4b5b-8b6f-4a31-8c09-1c81a9b90011';
const admin=f.adminUser,site=f.site,target=f.switchUser;
const literal=(s:string)=>"'"+s.replaceAll("'","''")+"'";
export function reusableFixtureSql(action:'seed'|'retire',operationId:string){
 if(!['seed','retire'].includes(action)||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(operationId))
  throw Error('Invalid fixture request');
 return `BEGIN;
SELECT pg_advisory_xact_lock(hashtextextended('vmms-staff-ui-proof-20261231',0));
SELECT pg_advisory_xact_lock(hashtextextended('vmms-staff-ui-reusable-control-v1',0));
SELECT set_config('app.organisation_id','${org}',true),set_config('app.site_id','${site}',true);
DO $fixture$
DECLARE existing boolean; r record; root uuid; event uuid; placement uuid;
BEGIN
 IF current_database()<>'raymond_gray_vmms_employee_stage' OR current_user<>'vmms_staging_owner'
 OR (SELECT encode(sha256(convert_to(string_agg(name||':'||coalesce(sha256,'')||E'\\n','' ORDER BY name COLLATE "C"),'UTF8')),'hex') FROM public.schema_migrations)
 IS DISTINCT FROM '${digest}'
 OR NOT EXISTS(SELECT 1 FROM public.vmms_ui_pilot_control_audit WHERE action='initialize')
 OR NOT EXISTS(SELECT 1 FROM pg_roles pr WHERE rolname='vmms_staff_ui_proof_worker'
  AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls OR rolinherit)
  AND shobj_description(pr.oid,'pg_authid')='vmms-ui-proof-bootstrap:061b76af99c70ef5c7d6d860704d33b60ac7a00a')
 OR NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='public.vmms_ui_fixture_receipts'::regclass
  AND relowner=current_user::regrole)
 OR has_table_privilege('vmms_staff_ui_proof_worker','public.vmms_ui_fixture_receipts','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_staff_ui_proof_worker' AND NOT rolcanlogin)
 OR EXISTS(SELECT 1 FROM pg_stat_activity WHERE usename='vmms_staff_ui_proof_worker')
 OR NOT pg_has_role(current_user,'pg_read_all_stats','USAGE') AND NOT (SELECT rolsuper FROM pg_roles WHERE rolname=current_user)
 THEN RAISE EXCEPTION 'Disabled isolated owner boundary required'; END IF;
 IF EXISTS(SELECT 1 FROM public.vmms_ui_fixture_receipts WHERE operation_id='${operationId}') THEN
  IF NOT EXISTS(SELECT 1 FROM public.vmms_ui_fixture_receipts WHERE operation_id='${operationId}' AND action='${action}')
  THEN RAISE EXCEPTION 'Operation conflict'; END IF;
  RETURN;
 END IF;
 SELECT EXISTS(SELECT 1 FROM organisations WHERE id='${org}') INTO existing;
 IF existing THEN
  IF NOT EXISTS(SELECT 1 FROM organisations WHERE id='${org}' AND name='Synthetic staff UI proof')
  OR NOT EXISTS(SELECT 1 FROM sites WHERE id='${site}' AND organisation_id='${org}' AND code='SYNTHETIC-UI' AND name='Synthetic staff UI proof')
  OR (SELECT count(*) FROM staff_users WHERE id IN ('${admin}','${target}') AND password_hash='disabled-synthetic'
   AND ((id='${admin}' AND username='synthetic-ui-admin') OR (id='${target}' AND username='synthetic-ui-switch')))<>2
  OR EXISTS(SELECT 1 FROM memberships WHERE user_id IN ('${admin}','${target}') AND site_id<>'${site}')
  OR EXISTS(SELECT 1 FROM memberships WHERE site_id='${site}' AND user_id NOT IN ('${admin}','${target}'))
  OR EXISTS(SELECT 1 FROM staff_identities WHERE staff_user_id IN ('${admin}','${target}')
   AND NOT (issuer=${literal(f.issuer)} AND ((staff_user_id='${admin}' AND subject=${literal(f.subjects[0])})
   OR (staff_user_id='${target}' AND subject=${literal(f.subjects[1])}))))
  OR EXISTS(SELECT 1 FROM staff_authority_grants WHERE staff_user_id IN ('${admin}','${target}'))
  OR EXISTS(SELECT 1 FROM staff_account_provisioning_requests WHERE organisation_id='${org}' AND site_id='${site}'
    AND (email<>${literal(f.invitationEmail)} OR state='active'))
  OR EXISTS(SELECT 1 FROM staff_invitation_actions WHERE organisation_id='${org}' AND site_id='${site}' AND state IN ('queued','processing'))
  THEN RAISE EXCEPTION 'Unexpected synthetic fixture scope'; END IF;
 END IF;
 ${action==='seed'?`
 IF existing THEN
  IF (SELECT count(*) FROM staff_users WHERE id IN ('${admin}','${target}') AND NOT active)<>2
  OR (SELECT count(*) FROM memberships WHERE site_id='${site}' AND user_id IN ('${admin}','${target}') AND NOT active)<>2
  OR EXISTS(SELECT 1 FROM staff_identities WHERE staff_user_id IN ('${admin}','${target}'))
  OR EXISTS(SELECT 1 FROM staff_sessions WHERE user_id IN ('${admin}','${target}'))
  OR EXISTS(SELECT 1 FROM staff_role_placements WHERE organisation_id='${org}' AND site_id='${site}' AND state='active')
  OR NOT EXISTS(SELECT 1 FROM domain_events WHERE organisation_id='${org}' AND site_id='${site}' AND event_type='synthetic.staff-ui-fixture-retired')
  THEN RAISE EXCEPTION 'Retired fixture required'; END IF;
  UPDATE staff_users SET active=true WHERE id IN ('${admin}','${target}');
  UPDATE memberships SET active=true,can_write=true,access_revision=access_revision+1,access_valid_after=clock_timestamp()
   WHERE site_id='${site}' AND user_id IN ('${admin}','${target}');
 ELSE
  IF EXISTS(SELECT 1 FROM sites WHERE id='${site}') OR EXISTS(SELECT 1 FROM staff_users WHERE id IN ('${admin}','${target}')
   OR username IN ('synthetic-ui-admin','synthetic-ui-switch'))
  OR EXISTS(SELECT 1 FROM staff_identities WHERE issuer=${literal(f.issuer)} AND subject IN (${literal(f.subjects[0])},${literal(f.subjects[1])}))
  THEN RAISE EXCEPTION 'Reserved identity collision'; END IF;
  INSERT INTO organisations(id,name) VALUES('${org}','Synthetic staff UI proof');
  INSERT INTO sites(id,organisation_id,code,name) VALUES('${site}','${org}','SYNTHETIC-UI','Synthetic staff UI proof');
  INSERT INTO staff_users(id,username,display_name,password_hash) VALUES
   ('${admin}','synthetic-ui-admin','synthetic-ui-admin','disabled-synthetic'),
   ('${target}','synthetic-ui-switch','synthetic-ui-switch','disabled-synthetic');
  INSERT INTO memberships(user_id,site_id,can_write) VALUES('${admin}','${site}',true),('${target}','${site}',true);
 END IF;
 IF EXISTS(SELECT 1 FROM staff_identities WHERE issuer=${literal(f.issuer)} AND subject IN (${literal(f.subjects[0])},${literal(f.subjects[1])}))
 THEN RAISE EXCEPTION 'Identity already linked'; END IF;
 INSERT INTO staff_identities(issuer,subject,staff_user_id) VALUES
  (${literal(f.issuer)},${literal(f.subjects[0])},'${admin}'),(${literal(f.issuer)},${literal(f.subjects[1])},'${target}');
 FOR r IN SELECT unnest(ARRAY['system-administrator','head-service-centre']) AS code LOOP
  placement:=gen_random_uuid();
  INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES(placement,'${org}','${site}','staff-role-placement');
  INSERT INTO staff_role_placements(id,organisation_id,site_id,staff_user_id,role_code,created_by,updated_by)
   VALUES(placement,'${org}','${site}','${admin}',r.code,'${admin}','${admin}');
  INSERT INTO staff_role_placement_history(organisation_id,site_id,placement_id,revision,staff_user_id,role_code,state,changed_by)
   VALUES('${org}','${site}',placement,1,'${admin}',r.code,'active','${admin}');
 END LOOP;
 `:`
 IF NOT existing THEN RAISE EXCEPTION 'Fixture absent'; END IF;
 IF (SELECT count(*) FROM staff_users WHERE id IN ('${admin}','${target}') AND active)<>2
 OR (SELECT count(*) FROM memberships WHERE site_id='${site}' AND user_id IN ('${admin}','${target}') AND active)<>2
 OR (SELECT count(*) FROM staff_identities WHERE staff_user_id IN ('${admin}','${target}'))<>2
 THEN RAISE EXCEPTION 'Active exact synthetic fixture required'; END IF;
 IF EXISTS(SELECT 1 FROM staff_account_provisioning_requests WHERE organisation_id='${org}' AND site_id='${site}'
  AND email=${literal(f.invitationEmail)} AND state='active') THEN RAISE EXCEPTION 'Active invitation cannot retire'; END IF;
 UPDATE staff_account_provisioning_requests SET state='failed',remote_state='failed',lease_token=NULL,lease_expires_at=NULL,
  revision=revision+1,updated_at=clock_timestamp() WHERE organisation_id='${org}' AND site_id='${site}'
  AND email=${literal(f.invitationEmail)} AND state IN ('queued','provisioning','invitation-issued');
 FOR r IN SELECT * FROM staff_role_placements WHERE organisation_id='${org}' AND site_id='${site}'
  AND staff_user_id IN ('${admin}','${target}') AND state='active' LOOP
  IF r.role_code NOT IN ('system-administrator','head-service-centre') THEN RAISE EXCEPTION 'Unexpected role'; END IF;
  UPDATE staff_role_placements SET state='ended',revision=revision+1,updated_by='${admin}',updated_at=now() WHERE id=r.id;
  INSERT INTO staff_role_placement_history(organisation_id,site_id,placement_id,revision,staff_user_id,role_code,reports_to_placement_id,state,changed_by)
   VALUES('${org}','${site}',r.id,r.revision+1,r.staff_user_id,r.role_code,r.reports_to_placement_id,'ended','${admin}');
 END LOOP;
 DELETE FROM staff_sessions WHERE user_id IN ('${admin}','${target}');
 UPDATE memberships SET active=false,access_revision=access_revision+1,access_valid_after=clock_timestamp()
  WHERE site_id='${site}' AND user_id IN ('${admin}','${target}') AND active;
 DELETE FROM staff_identities WHERE issuer=${literal(f.issuer)} AND
  ((subject=${literal(f.subjects[0])} AND staff_user_id='${admin}') OR (subject=${literal(f.subjects[1])} AND staff_user_id='${target}'));
 UPDATE staff_users SET active=false WHERE id IN ('${admin}','${target}');
 `}
 root:=gen_random_uuid();event:=gen_random_uuid();
 INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES(root,'${org}','${site}','synthetic-ui-proof');
 INSERT INTO domain_events(id,organisation_id,site_id,aggregate_id,aggregate_type,aggregate_version,actor_id,event_type,reason,previous_state,new_state)
 VALUES(event,'${org}','${site}',root,'synthetic-ui-proof',1,'${admin}','synthetic.staff-ui-fixture-${action==='seed'?'seeded':'retired'}',
 'Approved isolated synthetic staging fixture','{}','{"synthetic":true}');
 INSERT INTO outbox(id,organisation_id,site_id,event_id,payload) VALUES(gen_random_uuid(),'${org}','${site}',event,'{"synthetic":true}');
 INSERT INTO public.vmms_ui_fixture_receipts(operation_id,action,event_id) VALUES('${operationId}','${action}',event);
END $fixture$;
COMMIT;`;
}

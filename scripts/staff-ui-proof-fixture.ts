import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {staffUiProof as f} from '../apps/api/src/staff-ui-proof-config.js';

export const fixtureOrg='c02b4b5b-8b6f-4a31-8c09-1c81a9b90011';
export const fixtureAdmin='c02b4b5b-8b6f-4a31-8c09-1c81a9b90014';
async function audit(c:PoolClient,action:string){
 const root=randomUUID(),event=randomUUID();
 await c.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'synthetic-ui-proof')",[root,fixtureOrg,f.site]);
 await c.query(`INSERT INTO domain_events(id,organisation_id,site_id,aggregate_id,aggregate_type,aggregate_version,actor_id,event_type,reason,previous_state,new_state)
  VALUES($1,$2,$3,$4,'synthetic-ui-proof',1,$5,$6,'Approved isolated synthetic staging fixture','{}',$7)`,
  [event,fixtureOrg,f.site,root,fixtureAdmin,action,JSON.stringify({synthetic:true,principal:'vmms_staging_owner'})]);
 await c.query('INSERT INTO outbox(id,organisation_id,site_id,event_id,payload) VALUES($1,$2,$3,$4,$5)',
  [randomUUID(),fixtureOrg,f.site,event,JSON.stringify({synthetic:true,action})]);
}
/** Exact isolated fixture only. No financial, technical or Operator grants are created. */
export async function changeStaffUiFixture(pool:Pool,operation:'check'|'seed'|'retire'){
 const c=await pool.connect();
 try{
  await c.query('BEGIN');
  const gate=(await c.query(`SELECT current_database()=$1 AS db,current_user='vmms_staging_owner' AS owner,
   EXISTS(SELECT 1 FROM schema_migrations WHERE name='404_staff_role_access_reauthentication.sql') AS ledger`,[f.database])).rows[0];
  assert.ok(Object.values(gate).every(v=>v===true));
  await c.query("SELECT pg_advisory_xact_lock(hashtextextended('vmms-staff-ui-proof-20261231',0))");
  // FORCE RLS also applies to non-superuser table owners in hosted staging.
  await c.query("SELECT set_config('app.organisation_id',$1,true),set_config('app.site_id',$2,true)",[fixtureOrg,f.site]);
  if(operation==='seed'||operation==='check'){
   const existing=(await c.query('SELECT name FROM organisations WHERE id=$1',[fixtureOrg])).rows[0];
   const ids=[fixtureAdmin,f.switchUser];
   if(existing){
    // Retirement retains immutable audit and role history. Reuse only the exact,
    // fully retired fixture, under the same transaction and advisory lock.
    assert.equal(existing.name,'Synthetic staff UI proof');
    assert.equal((await c.query("SELECT 1 FROM sites WHERE id=$1 AND organisation_id=$2 AND code='SYNTHETIC-UI' AND name='Synthetic staff UI proof'",[f.site,fixtureOrg])).rowCount,1);
    assert.equal((await c.query("SELECT 1 FROM staff_users WHERE id=ANY($1::uuid[]) AND NOT active AND password_hash='disabled-synthetic' AND ((id=$2 AND username='synthetic-ui-admin') OR (id=$3 AND username='synthetic-ui-switch'))",[ids,fixtureAdmin,f.switchUser])).rowCount,2);
    assert.equal((await c.query('SELECT 1 FROM memberships WHERE user_id=ANY($1::uuid[]) AND site_id=$2 AND NOT active',[ids,f.site])).rowCount,2);
    assert.equal((await c.query('SELECT 1 FROM memberships WHERE user_id=ANY($1::uuid[]) AND (active OR site_id<>$2)',[ids,f.site])).rowCount,0);
    assert.equal((await c.query('SELECT 1 FROM memberships WHERE site_id=$1 AND NOT(user_id=ANY($2::uuid[]))',[f.site,ids])).rowCount,0);
    assert.equal((await c.query('SELECT 1 FROM staff_sessions WHERE user_id=ANY($1::uuid[])',[ids])).rowCount,0);
    assert.equal((await c.query('SELECT 1 FROM staff_identities WHERE staff_user_id=ANY($1::uuid[])',[ids])).rowCount,0);
    assert.equal((await c.query('SELECT 1 FROM staff_authority_grants WHERE staff_user_id=ANY($1::uuid[])',[ids])).rowCount,0);
    assert.equal((await c.query("SELECT 1 FROM staff_role_placements WHERE organisation_id=$1 AND site_id=$2 AND state='active'",[fixtureOrg,f.site])).rowCount,0);
    assert.equal((await c.query("SELECT 1 FROM staff_account_provisioning_requests WHERE organisation_id=$1 AND site_id=$2 AND (email<>$3 OR state<>'failed')",[fixtureOrg,f.site,f.invitationEmail])).rowCount,0);
    assert.equal((await c.query("SELECT 1 FROM staff_invitation_actions WHERE organisation_id=$1 AND site_id=$2 AND state IN ('queued','processing')",[fixtureOrg,f.site])).rowCount,0);
    assert.equal((await c.query("SELECT 1 FROM domain_events WHERE organisation_id=$1 AND site_id=$2 AND event_type='synthetic.staff-ui-fixture-retired' LIMIT 1",[fixtureOrg,f.site])).rowCount,1);
    if(operation==='seed'){
     await c.query('UPDATE staff_users SET active=true WHERE id=ANY($1::uuid[])',[ids]);
     await c.query('UPDATE memberships SET active=true,can_write=true,access_revision=access_revision+1,access_valid_after=clock_timestamp() WHERE site_id=$1 AND user_id=ANY($2::uuid[])',[f.site,ids]);
    }
   }else if(operation==='seed'){
    await c.query('INSERT INTO organisations(id,name) VALUES($1,$2)',[fixtureOrg,'Synthetic staff UI proof']);
    await c.query('INSERT INTO sites(id,organisation_id,code,name) VALUES($1,$2,$3,$4)',[f.site,fixtureOrg,'SYNTHETIC-UI','Synthetic staff UI proof']);
   }
   assert.equal((await c.query('SELECT 1 FROM staff_identities WHERE issuer=$1 AND subject=ANY($2::text[])',[f.issuer,[...f.subjects]])).rowCount,0);
   if(operation==='check'){
    if(!existing){
     assert.equal((await c.query('SELECT 1 FROM sites WHERE id=$1',[f.site])).rowCount,0);
     assert.equal((await c.query('SELECT 1 FROM staff_users WHERE id=ANY($1::uuid[]) OR username=ANY($2::text[])',[[fixtureAdmin,f.switchUser],['synthetic-ui-admin','synthetic-ui-switch']])).rowCount,0);
    }
    await c.query('COMMIT');return;
   }
   for(const [id,name,subject] of [[fixtureAdmin,'synthetic-ui-admin',f.subjects[0]],[f.switchUser,'synthetic-ui-switch',f.subjects[1]]]){
    if(!existing){
     await c.query('INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,$2,$2,$3)',[id,name,'disabled-synthetic']);
     await c.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,true)',[id,f.site]);
    }
    await c.query('INSERT INTO staff_identities(issuer,subject,staff_user_id) VALUES($1,$2,$3)',[f.issuer,subject,id]);
   }
   // Separate explicit fixture bootstrap of the independent approver's two roles.
   // The target starts with no role and receives Head through the normal UI command.
   for(const role of ['system-administrator','head-service-centre']){
    const id=randomUUID();
    await c.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'staff-role-placement')",[id,fixtureOrg,f.site]);
    await c.query('INSERT INTO staff_role_placements(id,organisation_id,site_id,staff_user_id,role_code,created_by,updated_by) VALUES($1,$2,$3,$4,$5,$4,$4)',[id,fixtureOrg,f.site,fixtureAdmin,role]);
    await c.query("INSERT INTO staff_role_placement_history(organisation_id,site_id,placement_id,revision,staff_user_id,role_code,state,changed_by) VALUES($1,$2,$3,1,$4,$5,'active',$4)",[fixtureOrg,f.site,id,fixtureAdmin,role]);
   }
   await audit(c,'synthetic.staff-ui-fixture-seeded');
  }else{
   const ids=[fixtureAdmin,f.switchUser];
   const organisation=(await c.query('SELECT 1 FROM organisations WHERE id=$1',[fixtureOrg])).rowCount;
   if(!organisation){
    // Bootstrap may have succeeded before the browser fixture was seeded.
    // Retire only when the entire reserved fixture is absent.
    assert.equal((await c.query('SELECT 1 FROM sites WHERE id=$1',[f.site])).rowCount,0);
    assert.equal((await c.query('SELECT 1 FROM staff_users WHERE id=ANY($1::uuid[])',[ids])).rowCount,0);
    assert.equal((await c.query('SELECT 1 FROM staff_identities WHERE issuer=$1 AND subject=ANY($2::text[])',[f.issuer,[...f.subjects]])).rowCount,0);
    await c.query('COMMIT');return;
   }
   const site=(await c.query("SELECT 1 FROM sites WHERE id=$1 AND organisation_id=$2 AND code='SYNTHETIC-UI'",[f.site,fixtureOrg])).rowCount;
   assert.equal(site,1);
   assert.equal((await c.query('SELECT 1 FROM memberships WHERE user_id=ANY($1::uuid[]) AND site_id<>$2',[ids,f.site])).rowCount,0);
   assert.equal((await c.query('SELECT 1 FROM staff_authority_grants WHERE staff_user_id=ANY($1::uuid[])',[ids])).rowCount,0);
   // Retire only this fixture's pending request after the Auth-side cancellation.
   const pending=(await c.query("SELECT id,email,state FROM staff_account_provisioning_requests WHERE organisation_id=$1 AND site_id=$2",[fixtureOrg,f.site])).rows;
   assert.ok(pending.every(r=>r.email===f.invitationEmail&&r.state!=='active'));
   assert.equal((await c.query("SELECT 1 FROM staff_invitation_actions WHERE organisation_id=$1 AND site_id=$2 AND state IN ('queued','processing')",[fixtureOrg,f.site])).rowCount,0);
   await c.query("UPDATE staff_account_provisioning_requests SET state='failed',remote_state='failed',lease_token=NULL,lease_expires_at=NULL,revision=revision+1,updated_at=clock_timestamp() WHERE organisation_id=$1 AND site_id=$2 AND email=$3 AND state IN ('queued','provisioning','invitation-issued')",[fixtureOrg,f.site,f.invitationEmail]);
   const roles=(await c.query("SELECT id,staff_user_id,role_code,revision,reports_to_placement_id FROM staff_role_placements WHERE organisation_id=$1 AND site_id=$2 AND staff_user_id=ANY($3::uuid[]) AND state='active'",[fixtureOrg,f.site,ids])).rows;
   for(const r of roles){
    assert.ok(['system-administrator','head-service-centre'].includes(r.role_code));
    await c.query("UPDATE staff_role_placements SET state='ended',revision=revision+1,updated_by=$1,updated_at=now() WHERE id=$2",[fixtureAdmin,r.id]);
    await c.query("INSERT INTO staff_role_placement_history(organisation_id,site_id,placement_id,revision,staff_user_id,role_code,reports_to_placement_id,state,changed_by) VALUES($1,$2,$3,$4,$5,$6,$7,'ended',$8)",
      [fixtureOrg,f.site,r.id,r.revision+1,r.staff_user_id,r.role_code,r.reports_to_placement_id,fixtureAdmin]);
   }
   await c.query('DELETE FROM staff_sessions WHERE user_id=ANY($1::uuid[])',[ids]);
   await c.query('UPDATE memberships SET active=false,access_revision=access_revision+1,access_valid_after=clock_timestamp() WHERE site_id=$1 AND user_id=ANY($2::uuid[])',[f.site,ids]);
   await c.query('DELETE FROM staff_identities WHERE issuer=$1 AND subject=ANY($2::text[]) AND staff_user_id=ANY($3::uuid[])',[f.issuer,[...f.subjects],ids]);
   await c.query('UPDATE staff_users SET active=false WHERE id=ANY($1::uuid[])',[ids]);
   await audit(c,'synthetic.staff-ui-fixture-retired');
  }
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}

import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {catchmentStageFixture as f} from '../apps/api/src/cloudflare-catchment-stage.js';

// All identifiers are reserved for the isolated, one-shot synthetic pilot.
const id=(suffix:string)=>'c02b4b5b-8b6f-4a31-8c09-1c81a9'+suffix;
const ids={verifier:id('000005'),party:id('000006'),customer:id('000007'),vehicle:id('000008'),
 evidence:id('000009'),account:id('00000a'),link:id('00000b'),root:id('00000c'),
 manage:id('00000d'),submit:id('00000e'),read:id('00000f'),consent:id('000010')};
async function event(c:PoolClient,version:number,action:string){
 const eventId=randomUUID();
 await c.query(`INSERT INTO domain_events(id,organisation_id,site_id,aggregate_id,aggregate_type,aggregate_version,actor_id,
  event_type,reason,previous_state,new_state) VALUES($1,$2,$3,$4,'synthetic-catchment-fixture',$5,$6,$7,
  'Isolated synthetic staging proof only.','{}',$8)`,[eventId,f.organisationId,f.siteId,ids.root,version,ids.verifier,action,JSON.stringify({synthetic:true,action})]);
 await c.query('INSERT INTO outbox(id,organisation_id,site_id,event_id,payload) VALUES($1,$2,$3,$4,$5)',
  [randomUUID(),f.organisationId,f.siteId,eventId,JSON.stringify({synthetic:true,action})]);
}
export async function changeSyntheticCatchmentFixture(pool:Pool,operation:'seed'|'retire'){
 const c=await pool.connect();
 try{
  await c.query('BEGIN');
  const gate=(await c.query(`SELECT current_database()='raymond_gray_vmms_employee_stage' AS db,
   current_user='vmms_staging_owner' AS owner,
   EXISTS(SELECT 1 FROM public.schema_migrations WHERE name='404_staff_role_access_reauthentication.sql') AS migrated`)).rows[0];
  if(!gate||Object.values(gate).some(x=>x!==true))throw Error('Synthetic staging owner boundary required.');
  await c.query("SELECT pg_advisory_xact_lock(hashtextextended('catchment-stage-fixture-20261231',0))");
  if(operation==='seed'){
   const existing=await c.query('SELECT 1 FROM public.organisations WHERE id=$1',[f.organisationId]);
   if(existing.rowCount)throw Error('Synthetic fixture already exists.');
   await c.query('INSERT INTO organisations(id,name) VALUES($1,$2)',[f.organisationId,'Synthetic catchment pilot']);
   await c.query('INSERT INTO sites(id,organisation_id,code,name) VALUES($1,$2,$3,$4)',[f.siteId,f.organisationId,'SYNTHETIC-CATCHMENT','Synthetic catchment pilot']);
   for(const [actor,label] of [[f.actorId,'integration'],[ids.verifier,'verifier']]){
    await c.query('INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,$2,$2,$3)',
      [actor,'synthetic-catchment-'+label,'disabled-synthetic-login']);
    await c.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,true)',[actor,f.siteId]);
   }
   for(const [grant,actor,cap] of [[ids.manage,ids.verifier,'catchment.membership.manage'],
     [ids.submit,f.actorId,'catchment.integration.submit'],[ids.read,f.actorId,'catchment.integration.read'],
     [ids.consent,f.actorId,'catchment.integration.consent']]){
    await c.query(`INSERT INTO staff_authority_grants(id,organisation_id,site_id,staff_user_id,capability,grant_revision,
     granted_by,basis_reference,valid_from,valid_until) VALUES($1,$2,$3,$4,$5,1,$6,'Synthetic staging fixture only',
     clock_timestamp(),clock_timestamp()+interval '30 minutes')`,[grant,f.organisationId,f.siteId,actor,cap,ids.verifier]);
   }
   await c.query("INSERT INTO parties(id,organisation_id,party_kind,display_name) VALUES($1,$2,'organisation','Synthetic')",[ids.party,f.organisationId]);
   await c.query("INSERT INTO customers(id,organisation_id,name,phone,email) VALUES($1,$2,'Synthetic','000','catchment@example.test')",[ids.customer,f.organisationId]);
   await c.query("INSERT INTO vehicles(id,organisation_id,customer_id,vin,registration,make,model) VALUES($1,$2,$3,'WVWZZZ1JZXW000001','SYNTHETIC','Synthetic','Synthetic')",[ids.vehicle,f.organisationId,ids.customer]);
   await c.query(`INSERT INTO evidence_records(id,organisation_id,site_id,scan_state,sha256,media_type,size_bytes,created_by,purpose_kind,target_id)
    VALUES($1,$2,$3,'accepted',$4,'application/pdf',100,$5,'work-order',$6)`,
    [ids.evidence,f.organisationId,f.siteId,'a'.repeat(64),ids.verifier,ids.vehicle]);
   await c.query(`INSERT INTO catchment_customer_accounts(id,organisation_id,site_id,party_id,vehicle_id,registered_address,
    accra_based,evidence_id,verified_by,grant_id,grant_revision) VALUES($1,$2,$3,$4,$5,'Synthetic',false,$6,$7,$8,1)`,
    [ids.account,f.organisationId,f.siteId,ids.party,ids.vehicle,ids.evidence,ids.verifier,ids.manage]);
   await c.query(`INSERT INTO catchment_v2_identity_links(id,organisation_id,site_id,customer_subject,vehicle_reference,account_id,evidence_id)
    VALUES($1,$2,$3,$4,$5,$6,$7)`,[ids.link,f.organisationId,f.siteId,f.customerSubject,f.vehicleReference,ids.account,ids.evidence]);
   await c.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'synthetic-catchment-fixture')",
    [ids.root,f.organisationId,f.siteId]);
   await event(c,1,'synthetic.catchment-fixture-seeded');
  }else{
   const link=await c.query('UPDATE catchment_v2_identity_links SET revoked_at=clock_timestamp() WHERE id=$1 AND organisation_id=$2 AND site_id=$3 AND revoked_at IS NULL',
    [ids.link,f.organisationId,f.siteId]);
   if(link.rowCount!==1)throw Error('Synthetic fixture not active.');
   await c.query(`INSERT INTO catchment_account_revocations(organisation_id,site_id,account_id,actor_id,grant_id,grant_revision,reason)
    VALUES($1,$2,$3,$4,$5,1,'Synthetic staging retirement')`,[f.organisationId,f.siteId,ids.account,ids.verifier,ids.manage]);
   await c.query(`UPDATE staff_authority_grants SET revoked_at=clock_timestamp(),revoked_by=$1,revocation_reason='Synthetic staging retirement'
    WHERE organisation_id=$2 AND site_id=$3 AND id=ANY($4::uuid[]) AND revoked_at IS NULL`,
    [ids.verifier,f.organisationId,f.siteId,[ids.manage,ids.submit,ids.read,ids.consent]]);
   await c.query('UPDATE memberships SET active=false WHERE site_id=$1 AND user_id=ANY($2::uuid[])',[f.siteId,[f.actorId,ids.verifier]]);
   await c.query('UPDATE staff_users SET active=false WHERE id=ANY($1::uuid[])',[[f.actorId,ids.verifier]]);
   await event(c,2,'synthetic.catchment-fixture-retired');
  }
  await c.query('COMMIT');
 }catch(error){await c.query('ROLLBACK');throw error;}finally{c.release();}
}

// Synthetic credentials and authority exist only in the disposable browser-test database.
import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {seedG2Browser} from './seed-g2-browser.js';
type Actor={id:string};
export async function seedHvPermit(db:Pool,org:string,site:string,actors:{
 creator:Actor;teamLead:Actor;supervisor:Actor;technician:Actor;advisor:Actor;qualityInspector?:Actor
}){
 const fixture=await seedG2Browser(db,org,site,actors,false,true);
 for(const [person,cap] of [
  [actors.creator.id,'technical.policy.draft'],[actors.creator.id,'technical.policy.withdraw'],
  [actors.teamLead.id,'technical.policy.approve'],[actors.supervisor.id,'hv.permit.issue'],
  [actors.teamLead.id,'hv.permit.review'],[actors.supervisor.id,'hv.permit.suspend'],
  [actors.supervisor.id,'hv.permit.close'],[actors.teamLead.id,'hv.permit.revoke'],
 ]){
  await db.query(`INSERT INTO public.staff_authority_grants
   (id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from)
   VALUES($1,$2,$3,$4,$5,1,$6,'Synthetic HV proof only',now()-interval '1 minute')`,
   [randomUUID(),org,site,person,cap,actors.creator.id]);
 }
 for(const [person,code] of [[actors.technician.id,'TEST-HV'],[actors.teamLead.id,'TEST-HV'],
  [actors.supervisor.id,'TEST-HV-ISS'],[actors.teamLead.id,'TEST-HV-REV'],[actors.supervisor.id,'TEST-HV-SUP']]){
  await db.query(`INSERT INTO public.staff_qualifications(id,organisation_id,site_id,staff_user_id,qualification_code,
   qualification_revision,state,evidence_reference,assessed_by,assessed_at,valid_from,powertrain_classes,vehicle_models,task_classes,systems)
   VALUES($1,$2,$3,$4,$5,1,'accepted','Synthetic HV proof only',$6,now(),now()-interval '1 minute',
    ARRAY['EV'],ARRAY['Vehicle'],ARRAY['repair'],ARRAY['TEST-SYSTEM'])`,[randomUUID(),org,site,person,code,actors.creator.id]);
 }
 return fixture;
}

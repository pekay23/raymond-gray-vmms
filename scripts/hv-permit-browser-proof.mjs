// Disposable loopback PostgreSQL and synthetic Chromium only.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {startEvidenceBrowserRuntime} from '../apps/api/test/support/evidence-browser-runtime.ts';
if(!process.argv.includes('--run')){console.log('Use --run with disposable loopback PostgreSQL.');process.exit(0);}
let runtime, vite, browser;
try{
 runtime=await startEvidenceBrowserRuntime({migrationDatabaseUrl:process.env.MIGRATION_DATABASE_URL,
  runtimeDatabaseUrl:process.env.DATABASE_URL,webOrigin:'http://127.0.0.1:1'});
 const f=await runtime.seedHvPermitForTest();
 vite=await createServer({root:resolve('apps/web'),configFile:resolve('apps/web/vite.config.ts'),
  server:{host:'127.0.0.1',port:0,proxy:{'/api':{target:runtime.apiOrigin,changeOrigin:false}}}});
 await vite.listen();
 const origin=new URL(vite.resolvedUrls.local[0]).origin;runtime.setWebOrigin(origin);
 browser=await chromium.launch({headless:true,...(process.env.VMMS_BROWSER_CHANNEL==='chromium'?{}:{channel:'chrome'})});
 const sessions={};
 async function login(name){
  const ctx=await browser.newContext({viewport:{width:1280,height:900},serviceWorkers:'block'});
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  assert.equal((await ctx.request.get(origin+'/api/v1/session')).status(),200);
  const csrf=(await ctx.cookies()).find(c=>c.name==='vmms_csrf');assert(csrf);
  const actor=runtime.actors[name];
  const res=await ctx.request.post(origin+'/api/v1/session',{headers:{Origin:origin,'X-CSRFToken':decodeURIComponent(csrf.value)},
   data:{username:actor.username,password:actor.password}});
  assert.equal(res.status(),200,await res.text());
  const page=await ctx.newPage();sessions[name]={ctx,page};return sessions[name];
 }
 const head=await login('creator'),lead=await login('teamLead'),supervisor=await login('supervisor'),worker=await login('technician');
 const root=origin+'/api/v1/sites/'+runtime.siteId,order='/work-orders/'+f.order;
 async function post(session,path,data){
  const csrf=(await session.ctx.cookies()).find(c=>c.name==='vmms_csrf');assert(csrf);
  return session.ctx.request.post(root+path,{headers:{Origin:origin,'X-CSRFToken':decodeURIComponent(csrf.value),
   'Idempotency-Key':randomUUID()},data});
 }
 async function ok(session,path,data){const r=await post(session,path,data);assert.equal(r.status(),200,await r.text());return r.json();}
 async function denied(session,path,data,status){const r=await post(session,path,data);assert.equal(r.status(),status,await r.text());return r.json();}
 for(const [name,responsibility] of [['supervisor','permit-issuer'],['teamLead','independent-reviewer'],['supervisor','supervisor']]){
  await ok(head,'/hv-responsibilities',{staffId:runtime.actors[name].id,responsibility,expectedVersion:0,
   state:'nominated',scopeReference:f.policy,reason:'Synthetic test nomination'});
 }
 const settings={technicalPolicyId:f.policy,evidenceId:f.instruction,maxValiditySeconds:3600,
  issuerQualification:'TEST-HV-ISS',reviewerQualification:'TEST-HV-REV',supervisorQualification:'TEST-HV-SUP'};
 await denied(worker,'/hv-permit-policies',{action:'draft',settings,reason:'Unauthorized'},403);
 const draft=await ok(head,'/hv-permit-policies',{action:'draft',settings,reason:'Synthetic policy draft'});
 const policy=await ok(lead,'/hv-permit-policies',{action:'approve',id:draft.id,expectedVersion:1,reason:'Synthetic independent review'});
 assert.equal(policy.state,'approved');
 for(const session of [head,lead]){
  const read=await session.ctx.request.get(root+'/hv-permit-policies');
  assert.equal(read.status(),200,await read.text());
  const data=await read.json();assert(data.policies.length>0);assert(data.technicalPolicies.length>0);
 }
 assert.equal((await worker.ctx.request.get(root+'/hv-permit-policies')).status(),403);
 const scope={scopeRevisionId:f.proposal,scopeDigest:'a'.repeat(64)};
 await ok(lead,order+'/technical-scope-review',{expectedVersion:3,...scope,policyId:f.policy,reason:'Synthetic technical review'});
 const decision={...scope,reason:'Synthetic decision',equipmentEvidenceId:null,equipmentAndSafetyConfirmed:false};
 await ok(head,order+'/g2-decisions/price',{...decision,expectedVersion:4});
 const dispatch={...decision,expectedVersion:5,equipmentEvidenceId:f.equipment,equipmentAndSafetyConfirmed:true};
 const blocked=await denied(supervisor,order+'/g2-decisions/dispatch',dispatch,409);
 assert.equal(blocked.error.code,'G2_HV_PERMIT_REQUIRED');
 const proposal={action:'propose',...scope,validUntil:new Date(Date.now()+1800000).toISOString(),
  equipmentEvidenceId:f.equipment,emergencyEvidenceId:f.equipment,supervisionEvidenceId:f.equipment,reason:'Synthetic permit'};
 await denied(worker,order+'/hv-permits',proposal,403);
 const permit=await ok(supervisor,order+'/hv-permits',proposal);
 await denied(supervisor,order+'/hv-permits',{action:'issue',id:permit.id,expectedVersion:1,reason:'Self review'},403);
 const duplicate=await denied(supervisor,order+'/hv-permits',proposal,409);
 assert.equal(duplicate.error.code,'HV_PERMIT_EXISTS');
 const issued=await ok(lead,order+'/hv-permits',{action:'issue',id:permit.id,expectedVersion:1,reason:'Synthetic independent review'});
 assert.equal(issued.state,'issued');
 await supervisor.page.goto(origin+'/sites/'+runtime.siteId+'/work-orders/'+f.order);
 await supervisor.page.getByText('Checklist, scope and source reports',{exact:true}).click();
 await supervisor.page.getByRole('heading',{name:'High-voltage permit'}).waitFor({timeout:30000});
 assert.equal(await supervisor.page.getByText('issued',{exact:true}).count()>0,true);
 await ok(supervisor,order+'/g2-decisions/dispatch',dispatch);
 await ok(supervisor,order+'/hv-permits',{action:'suspend',id:permit.id,expectedVersion:2,reason:'Synthetic suspension'});
 const revoked=await denied(worker,'/my-tasks/'+f.order+'/'+f.task+'/work-entries',{
  expectedWorkPlanRevisionId:f.plan,expectedAssignmentRevision:1,kind:'action',result:'done',
  summary:'Synthetic action',detail:'Synthetic verification',observedAt:null,evidenceIds:[f.equipment],
  supersedesEntryId:null,correctionReason:null},409);
 assert.equal(revoked.error.code,'G2_HV_PERMIT_REQUIRED');
 console.log('PASS scoped HV policy, independent permit, dispatch and suspension');
}finally{
 if(browser)await browser.close();if(vite)await vite.close();if(runtime)await runtime.close();
}

// Opt-in synthetic G2 browser proof. Requires a disposable local PostgreSQL cluster.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {startEvidenceBrowserRuntime} from '../apps/api/test/support/evidence-browser-runtime.ts';
if(!process.argv.includes('--run')) { console.log('Use --run with disposable loopback PostgreSQL.'); process.exit(0); }
let runtime, vite, browser, scanner, scannerLoop;
const scannerController=new AbortController();
try {
 if(process.argv.includes('--scan')) {
  const {startLocalClamAv}=await import('./vmms-local-clamav.mjs');
  scanner=await startLocalClamAv();
 }
 runtime=await startEvidenceBrowserRuntime({includeQualityInspector:process.argv.includes('--inspection'),localClamAvPort:scanner?.port,migrationDatabaseUrl:process.env.MIGRATION_DATABASE_URL,
  runtimeDatabaseUrl:process.env.DATABASE_URL,webOrigin:'http://127.0.0.1:1'});
 if(scanner) scannerLoop=runtime.runLocalScanner(scannerController.signal);
 const fixture=await runtime.seedG2ForTest();
 vite=await createServer({root:resolve('apps/web'),configFile:resolve('apps/web/vite.config.ts'),
  server:{host:'127.0.0.1',port:0,proxy:{'/api':{target:runtime.apiOrigin,changeOrigin:false}}}});
 await vite.listen();
 const origin=new URL(vite.resolvedUrls.local[0]).origin;
 runtime.setWebOrigin(origin);
 browser=await chromium.launch({headless:true,...(process.env.VMMS_BROWSER_CHANNEL==='chromium'?{}:{channel:'chrome'})});
 const url=origin+'/sites/'+runtime.siteId+'/work-orders/'+fixture.order;
 async function pageFor(actor) {
  const ctx=await browser.newContext({viewport:{width:1280,height:900},serviceWorkers:'block'});
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  const session=await ctx.request.get(origin+'/api/v1/session');
  assert.equal(session.status(),200);
  const csrf=(await ctx.cookies()).find(c=>c.name==='vmms_csrf'); assert(csrf);
  const login=await ctx.request.post(origin+'/api/v1/session',{headers:{Origin:origin,'X-CSRFToken':decodeURIComponent(csrf.value)},
   data:{username:actor.username,password:actor.password}});
  assert.equal(login.status(),200);
  const page=await ctx.newPage(); page.setDefaultTimeout(20000);
  await page.goto(url); return {ctx,page};
 }
 const intake=await pageFor(runtime.actors.advisor);
 await intake.page.goto(origin+'/sites/'+runtime.siteId+'/intake');
 await intake.page.getByRole('heading',{name:'Register a vehicle visit',exact:true}).waitFor();
 assert.ok(!intake.page.url().includes(runtime.siteId),'legacy site URL must redirect to a readable address');
 assert.equal(await intake.page.getByRole('heading',{name:'Register a vehicle visit',exact:true}).count(),1);
 assert.equal(await intake.page.getByText('Register a vehicle visit for operations review.',{exact:true}).count(),0);
 await intake.page.setViewportSize({width:375,height:812});
 assert.equal(await intake.page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,'mobile page must not overflow');
 await intake.page.setViewportSize({width:1280,height:900});
 console.log('PASS readable site URL, single intake title and compact mobile layout');
 await intake.page.getByLabel('Vehicle identification number (VIN)').fill('1HGCM82633A004352');
 await intake.page.getByRole('button',{name:'Find vehicle at this site'}).click();
 await intake.page.getByRole('button',{name:'Use this vehicle'}).click();
 const related=intake.page.getByRole('link',{name:/SYN-G2-BROWSER/});
 await related.waitFor();
 assert.equal(await related.getAttribute('href'),'/sites/synthetic-browser-site/work-orders/'+fixture.order);
 assert.equal(await related.getAttribute('target'),'_blank');
 console.log('PASS returning vehicle shows scoped related job without discarding intake');
 async function openApproval(session,label) {
  await session.page.goto(origin+'/sites/'+runtime.siteId+'/today');
  const link=session.page.getByRole('link',{name:'SYN-G2-BROWSER · '+label});
  await link.waitFor();
  await link.click();
  const anchor=label==='Technical scope review'?'technical-scope-review':'g2-authorization';
  assert.ok(session.page.url().endsWith('#'+anchor));
  await session.page.locator('#'+anchor).waitFor();
  await session.page.getByRole('list',{name:'Approval progression'}).getByText('Next decision').waitFor();
 }
 const reviewer=await pageFor(runtime.actors.teamLead);
 await openApproval(reviewer,'Technical scope review');
 await reviewer.page.getByLabel('Approved technical policy').selectOption(fixture.policy);
 await reviewer.page.getByLabel('Technical review notes').fill('Synthetic browser review');
 await reviewer.page.getByRole('button',{name:'Record technical review'}).click();
 await reviewer.page.getByText(/Technical review recorded by/).waitFor();
 assert.equal(await reviewer.page.getByRole('button',{name:'Record price review'}).count(),0);
 console.log('PASS technical review and separate price authority');
 const price=await pageFor(runtime.actors.creator);
 await openApproval(price,'Price review');
 await price.page.getByLabel('Price review notes').fill('Synthetic price review');
 await price.page.getByRole('button',{name:'Record price review'}).click();
 await price.page.getByText(/Price review: Recorded by/).waitFor();
 console.log('PASS independent price review');
 const dispatch=await pageFor(runtime.actors.supervisor);
 await openApproval(dispatch,'Dispatch authorization');
 assert.equal(await dispatch.page.getByText('Checklist, scope and source reports',{exact:true}).evaluate(el=>el.parentElement.open),true,'approval link must expand the Supervisor panel');
 // A browser-only projection exercises the blocked presentation without
 // inventing a permit or changing the synthetic server's authorization policy.
 const blockedProjection=async route=>{
  const response=await route.fetch();
  const data=await response.json();
  await route.fulfill({response,json:{...data,requirements:{...data.requirements,highVoltage:true}}});
 };
 await dispatch.page.route('**/g2-decisions',blockedProjection);
 await dispatch.page.reload();
 await dispatch.page.getByText('Dispatch is blocked',{exact:true}).waitFor();
 assert.equal(await dispatch.page.getByRole('button',{name:'Authorize dispatch'}).count(),0);
 await dispatch.page.getByRole('list',{name:'Approval progression'}).getByText('Blocked').waitFor();
 await dispatch.page.unroute('**/g2-decisions',blockedProjection);
 await dispatch.page.reload();
 await dispatch.page.getByLabel('Accepted equipment and safety evidence').selectOption(fixture.equipment);
 await dispatch.page.getByLabel(/I confirm the applicable equipment/).check();
 await dispatch.page.getByLabel('Dispatch notes').fill('Synthetic dispatch');
 await dispatch.page.getByRole('button',{name:'Authorize dispatch'}).click();
 await dispatch.page.getByText(/Dispatch: Recorded by/).waitFor();
 console.log('PASS dispatch with scoped evidence and confirmation');
 const worker=await pageFor(runtime.actors.technician);
 const deniedQueue=await worker.ctx.request.get(origin+'/api/v1/sites/'+runtime.siteId+'/g2-review-queue');
 assert.equal(deniedQueue.status(),200);
 assert.deepEqual(await deniedQueue.json(),{enabled:false,items:[],hasMore:false});
 const foreignQueue=await worker.ctx.request.get(origin+'/api/v1/sites/'+crypto.randomUUID()+'/g2-review-queue');
 assert.equal(foreignQueue.status(),403);
 const completedQueue=await dispatch.ctx.request.get(origin+'/api/v1/sites/'+runtime.siteId+'/g2-review-queue');
 assert.equal(completedQueue.status(),200);
 assert.equal((await completedQueue.json()).items.some(item=>item.id===fixture.order),false);
 console.log('PASS scoped G2 approval discovery and no-grant denial');
 await worker.page.getByText(/Technical review recorded by/).waitFor();
 assert.equal(await worker.page.getByRole('button',{name:'Authorize dispatch'}).count(),0);
 console.log('PASS technician read-only authorization view');
 // Exercise the signed progression against the same disposable fixture.
 async function post(session,path,data,withCsrf=true) {
  const csrf=(await session.ctx.cookies()).find(c=>c.name==='vmms_csrf'); assert(csrf);
  return session.ctx.request.post(origin+'/api/v1/sites/'+runtime.siteId+path,{
   headers:{Origin:origin,...(withCsrf?{'X-CSRFToken':decodeURIComponent(csrf.value)}:{}),
    'Idempotency-Key':crypto.randomUUID()},data});
 }
 const orderPath='/work-orders/'+fixture.order;
 const completionBody={expectedVersion:6,policyId:fixture.policy,reason:'Synthetic completion review'};
 const noCsrf=await post(dispatch,orderPath+'/technical-completion',completionBody,false);
 assert.equal(noCsrf.status(),403);
 const premature=await post(dispatch,orderPath+'/technical-completion',completionBody);
 assert.equal(premature.status(),409,await premature.text());
 assert.equal((await premature.json()).error.code,'TASK_EVIDENCE_REQUIRED');
 const taskPath='/my-tasks/'+fixture.order+'/'+fixture.task;
 const assignment={expectedWorkPlanRevisionId:fixture.plan,expectedAssignmentRevision:1};
 const entry=await post(worker,taskPath+'/work-entries',{...assignment,kind:'action',result:'done',
  summary:'Synthetic action',detail:'Synthetic verification only',observedAt:null,
  evidenceIds:[fixture.equipment],supersedesEntryId:null,correctionReason:null});
 assert.equal(entry.status(),200,await entry.text());
 const undeclared=await post(dispatch,orderPath+'/technical-completion',completionBody);
 assert.equal(undeclared.status(),409,await undeclared.text());
 assert.equal((await undeclared.json()).error.code,'TASK_DECLARATION_REQUIRED');
 const declaration=await post(worker,taskPath+'/activity',{...assignment,entryType:'request',progressState:null,
  requestType:'supervisor-review',completionDeclaration:{actionsSummary:'Synthetic action',
   checksSummary:'Synthetic checks',outcome:'reported-complete',remainingWork:'None'},note:'Synthetic declaration'});
 assert.equal(declaration.status(),200,await declaration.text());
 const readyView=await dispatch.ctx.request.get(origin+'/api/v1/sites/'+runtime.siteId+orderPath);
 assert.equal(readyView.status(),200,await readyView.text());
 const readiness=(await readyView.json()).completionReadiness;
 assert.equal(readiness.state,'ready-for-review',JSON.stringify(readiness.blockers));
 assert.deepEqual(readiness.blockers,[]);
 const completion=await post(dispatch,orderPath+'/technical-completion',completionBody);
 assert.equal(completion.status(),201,await completion.text());
 const completed=await completion.json();
 const unauthorizedRelease=await post(worker,orderPath+'/technical-release',
  {...completionBody,expectedVersion:completed.version,collectionZoneReference:'Synthetic collection zone'});
 assert.equal(unauthorizedRelease.status(),403,await unauthorizedRelease.text());
 let releaseVersion=completed.version;
 if(process.argv.includes('--inspection')) {
  const releaseEarly=await post(reviewer,orderPath+'/technical-release',{...completionBody,expectedVersion:releaseVersion,collectionZoneReference:'Synthetic collection zone'});
  assert.equal(releaseEarly.status(),409,await releaseEarly.text());
  assert.equal((await releaseEarly.json()).error.code,'INDEPENDENT_INSPECTION_REQUIRED');
  const inspector=await pageFor(runtime.actors.qualityInspector);
  const inspection=await post(inspector,orderPath+'/independent-inspections',
   {...completionBody,expectedVersion:releaseVersion,evidenceId:fixture.equipment,outcome:'passed'});
  assert.equal(inspection.status(),201,await inspection.text());
  releaseVersion=(await inspection.json()).version;
  console.log('PASS independent inspection required before release');
 }
 const release=await post(reviewer,orderPath+'/technical-release',
  {...completionBody,expectedVersion:releaseVersion,collectionZoneReference:'Synthetic collection zone'});
 assert.equal(release.status(),201,await release.text());
 const released=await release.json();
 const postBody={expectedVersion:released.version,releaseId:released.id,evidenceId:fixture.equipment,
  outcome:'passed',reason:'Synthetic separate post-release check'};
 const head=await pageFor(runtime.actors.creator);
 const handoverBody={expectedWorkOrderVersion:released.version,technicalReleaseId:released.id,
  invoiceRevisionId:crypto.randomUUID(),recipientName:'Synthetic recipient',custodyReference:'Synthetic custody',
  handoverNotes:'Synthetic handover'};
 const earlyHandover=await post(head,orderPath+'/commercial-handover',handoverBody);
 assert.equal(earlyHandover.status(),409,await earlyHandover.text());
 assert.equal((await earlyHandover.json()).error.code,'POST_RELEASE_INSPECTION_REQUIRED');
 const deniedPost=await post(reviewer,orderPath+'/post-release-inspections',postBody);
 assert.equal(deniedPost.status(),403,await deniedPost.text());
 const postCheck=await post(head,orderPath+'/post-release-inspections',postBody);
 assert.equal(postCheck.status(),201,await postCheck.text());
 const checked=await postCheck.json();
 const noInvoice=await post(head,orderPath+'/commercial-handover',{...handoverBody,expectedWorkOrderVersion:checked.version});
 assert.equal(noInvoice.status(),409,await noInvoice.text());
 assert.equal((await noInvoice.json()).error.code,'ISSUED_INVOICE_REQUIRED');

 // Report a newly observed hazard after release through the separate UI path.
 await head.page.reload();
 await head.page.getByRole('button',{name:'Report hold',exact:true}).click();
 await head.page.getByLabel('Reason',{exact:true}).fill('Synthetic post-release hazard');
 await head.page.getByLabel('Observation or source reference').fill('Synthetic observation');
 const hazardResponse=head.page.waitForResponse(r=>r.url().endsWith('/post-release-holds')&&r.request().method()==='POST');
 await head.page.getByRole('button',{name:'Save hold',exact:true}).click();
 const hazard=await hazardResponse;
 assert.equal(hazard.status(),200,await hazard.text());
 const hazardOrder=await hazard.json();
 assert.ok(hazardOrder.holds.some(h=>h.postRelease&&h.reason==='Synthetic post-release hazard'));
 const blockedInspection=await post(head,orderPath+'/post-release-inspections',{...postBody,expectedVersion:hazardOrder.version});
 assert.equal(blockedInspection.status(),409,await blockedInspection.text());
 assert.equal((await blockedInspection.json()).error.code,'RELEASE_STALE');
 console.log('PASS post-release hazard reporting and inspection denial');

 console.log('PASS collection-zone release and separate Head inspection');

 console.log('PASS G3 declaration/evidence and G4 independent authority, CSRF and deny paths');

 if(scanner) {
  const imagePage=await pageFor(runtime.actors.creator);
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
  await imagePage.page.locator('#work-order-evidence-file').setInputFiles({name:'synthetic-g2-image.png',mimeType:'image/png',buffer:png});
  await imagePage.page.getByRole('button',{name:'Upload evidence',exact:true}).click();
  const row=imagePage.page.getByRole('listitem').filter({hasText:'synthetic-g2-image.png'});
  // Refresh the page while the real local scanner processes the upload.
  await row.waitFor({timeout:30000});
  const deadline=Date.now()+90000;
  while(await row.getByText('Security check passed').count()===0 && Date.now()<deadline) {
   await imagePage.page.waitForTimeout(1000);
   await imagePage.page.reload();
   await row.waitFor({timeout:15000});
  }
  await row.getByText('Security check passed').waitFor({timeout:1000});
  await row.getByRole('button',{name:'Attach synthetic-g2-image.png to work order'}).click();
  await row.getByText(/Attached by/).waitFor();
  const link=await row.getByRole('link',{name:'Download synthetic-g2-image.png'}).getAttribute('href');
  assert(link);
  const downloaded=await imagePage.ctx.request.get(new URL(link,origin).href);
  assert.equal(downloaded.status(),200);
  assert.deepEqual(await downloaded.body(),png);
  console.log('PASS real ClamAV scan, work-order attachment and authenticated image download');
 }

} finally {
 scannerController.abort(); await scannerLoop;
 await browser?.close(); await vite?.close(); await runtime?.close(); await scanner?.close();
}

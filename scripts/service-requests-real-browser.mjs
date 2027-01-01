import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { config as loadEnv } from 'dotenv';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { createServer } from 'vite';
import { startEvidenceBrowserRuntime } from '../apps/api/test/support/evidence-browser-runtime.ts';

if (!process.argv.includes('--run')) {console.log('Opt-in only: node --import tsx scripts/service-requests-real-browser.mjs --run');process.exit(0);}
const root=fileURLToPath(new URL('../',import.meta.url));
loadEnv({path:resolve(root,'.env'),quiet:true});
let runtime,vite,browser,context;let failed=false;
function siteDateTimeInput(instant,timeZone){
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(instant);
  const values=Object.fromEntries(parts.filter(part=>part.type!=='literal').map(part=>[part.type,part.value]));
  return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
}
try {
  runtime=await startEvidenceBrowserRuntime({migrationDatabaseUrl:process.env.MIGRATION_DATABASE_URL,runtimeDatabaseUrl:process.env.DATABASE_URL,webOrigin:'http://127.0.0.1:1'});
  console.log(`LOCAL: disposable database ${runtime.databaseName}`);
  vite=await createServer({root:resolve(root,'apps/web'),configFile:resolve(root,'apps/web/vite.config.ts'),server:{host:'127.0.0.1',port:0,proxy:{'/api':{target:runtime.apiOrigin,changeOrigin:false}}}});
  await vite.listen();const origin=new URL(vite.resolvedUrls.local[0]).origin;runtime.setWebOrigin(origin);
  browser=await chromium.launch({headless:true,channel:process.env.VMMS_BROWSER_CHANNEL||'msedge'});
  context=await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'block'});context.setDefaultTimeout(15000);
  const bootstrap=await context.request.get(`${origin}/api/v1/session`);assert.equal(bootstrap.status(),200);
  const csrf=(await context.cookies()).find(cookie=>cookie.name==='vmms_csrf');assert(csrf);
  const login=await context.request.post(`${origin}/api/v1/session`,{headers:{Origin:origin,'X-CSRFToken':decodeURIComponent(csrf.value)},data:{username:runtime.actors.creator.username,password:runtime.actors.creator.password}});assert.equal(login.status(),200);
  const currentCsrf=(await context.cookies()).find(cookie=>cookie.name==='vmms_csrf');assert(currentCsrf);
  const role=await context.request.post(`${origin}/api/v1/sites/${runtime.siteId}/staff/role-placements`,{headers:{Origin:origin,'X-CSRFToken':decodeURIComponent(currentCsrf.value),'Idempotency-Key':randomUUID()},data:{staffUserId:runtime.actors.peer.id,roleCode:'service-advisor',reportsToPlacementId:null,expectedVersion:0,reason:'Synthetic browser assignment test'}});
  assert.equal(role.status(),200,await role.text());
  const sessionResponse=await context.request.get(`${origin}/api/v1/session`);assert.equal(sessionResponse.status(),200);const session=await sessionResponse.json();
  const sessionCsrf=(await context.cookies()).find(cookie=>cookie.name==='vmms_csrf');assert(sessionCsrf);
  const site=session.sites.find(item=>item.id===runtime.siteId);assert(site?.timeZone);
  const overdueCallbackInput=siteDateTimeInput(new Date(Date.now()-15*60*1000),site.timeZone);
  const intake=await context.request.post(`${origin}/api/v1/sites/${runtime.siteId}/intake-drafts`,{headers:{Origin:origin,'X-CSRFToken':decodeURIComponent(sessionCsrf.value),'Idempotency-Key':randomUUID()},data:{client:{kind:'new',partyKind:'organisation',name:'Synthetic Client',phone:'',email:''},owner:{kind:'new',partyKind:'person',name:'Synthetic Owner',phone:'',email:''},visitContact:{kind:'new',name:'Synthetic Driver',phone:'+233200000000',email:''},vehicle:{kind:'new',vin:'WVWZZZ1JZXW778802',registration:'SYN-123',make:'Synthetic',model:'EV',variant:'',powertrain:'Battery'},odometerKm:100,socPercent:50,powertrainClass:'EV',warrantyStatus:'unknown',warrantyConfirmationNote:'',complaint:'Synthetic complaint'}});
  assert.equal(intake.status(),200,await intake.text());const job=await intake.json();
  const page=await context.newPage();const errors=[];const relatedResponses=[];page.on('pageerror',error=>errors.push(error.message));
  page.on('response',response=>{if(response.url().includes('/service-requests'))relatedResponses.push({status:response.status(),url:new URL(response.url()).pathname});});
  let lost=false,command=null;
  await page.route(`**/api/v1/sites/${runtime.siteId}/service-requests`,async route=>{
    if(route.request().method()==='POST'&&!lost){command=route.request().headers()['idempotency-key'];assert(command);const response=await route.fetch();assert.equal(response.status(),200,await response.text());lost=true;return route.abort('failed');}
    if(route.request().method()==='POST')assert.equal(route.request().headers()['idempotency-key'],command);
    return route.continue();
  });
  await page.goto(`${origin}/sites/${runtime.siteId}/requests`,{waitUntil:'domcontentloaded'});
  await page.getByRole('button',{name:'New request'}).click();
  await page.getByText('Call prompts for this request').click();
  for (const [kind, question] of [
    ['repair-maintenance','What happened, when did it start, and is it still happening?'],
    ['routine-maintenance','What service is being requested, and what mileage or date was reported?'],
    ['psai','What shipping or shipment reference was provided?'],
    ['ev-assessment','What was reported about the incident and the vehicle’s current location?'],
    ['service-centre-pdi','Where is the vehicle coming from, if known?'],
  ]) {
    await page.getByLabel('What does the vehicle need?').selectOption(kind);
    await page.getByText(question,{exact:true}).waitFor();
  }
  await page.getByText('Call prompts for this request').click();
  await page.getByLabel('Keep this draft in this browser tab for up to eight hours').check();
  await page.getByLabel('What does the vehicle need?').selectOption('service-centre-pdi');
  await page.getByLabel('Reported vehicle source').selectOption('partner-garage');
  await page.getByLabel('What was reported?').fill('Synthetic real service request');
  await page.getByLabel('Who contacted us?').fill('Synthetic caller');
  await page.getByLabel('Contact phone number').fill('+233200000099');
  await page.getByLabel('How are they connected to the visit?').selectOption('driver');
  await page.getByLabel('Someone needs to contact them again').check();
  await page.getByLabel('Next step').fill('Call after the workshop assessment');
  await page.getByLabel('Callback time, if agreed').fill(overdueCallbackInput);
  await page.getByRole('button',{name:'Save request'}).click();
  await page.getByRole('button',{name:'Retry save'}).waitFor();
  await page.reload();await page.getByRole('button',{name:'New request'}).click();
  await page.getByText('Saved draft restored for this account and service centre.').waitFor();
  await page.getByRole('button',{name:'Retry save'}).click();
  await page.getByRole('heading',{name:'Request details'}).waitFor();
  await page.getByRole('region',{name:'Request details'}).getByText('+233200000099',{exact:true}).waitFor();
  await page.getByRole('region',{name:'Request details'}).getByText('Requested service: Service Centre pre-delivery inspection',{exact:true}).waitFor();
  await page.getByRole('region',{name:'Request details'}).getByText('Partner garage',{exact:true}).waitFor();
  await page.getByRole('region',{name:'Request details'}).getByText('Driver',{exact:true}).waitFor();
  await page.getByRole('region',{name:'Request details'}).getByText('Next action: Call after the workshop assessment').waitFor();
  await page.getByRole('region',{name:'Request details'}).getByText(/Responsible: Synthetic/).waitFor();
  await page.unroute(`**/api/v1/sites/${runtime.siteId}/service-requests`);
  const queue=await context.request.get(`${origin}/api/v1/sites/${runtime.siteId}/service-requests`);assert.equal(queue.status(),200);
  const data=await queue.json();assert.equal(data.totalCount,1);assert.equal(data.items[0].requestKind,'service-centre-pdi');assert.equal(data.items[0].vehicleSource,'partner-garage');assert.equal(data.items[0].concern,'Synthetic real service request');assert.equal(data.items[0].reportedContactName,'Synthetic caller');assert.equal(data.items[0].reportedContactPhone,'+233200000099');assert.equal(data.items[0].reportedContactRelationship,'driver');assert.equal(data.items[0].nextAction,'Call after the workshop assessment');assert.ok(Date.parse(data.items[0].callbackDueAt)<Date.now(),'The fixture must be overdue in the API.');
  const todayPath=`${origin}/sites/${runtime.siteId}/today`;
  await page.goto(todayPath);
  const callbackPanel=page.getByRole('region',{name:'Callbacks due'});
  await callbackPanel.getByRole('heading',{name:/Overdue/}).waitFor();
  await callbackPanel.getByRole('link',{name:'Call after the workshop assessment'}).waitFor();
  await callbackPanel.getByText('Synthetic real service request',{exact:true}).waitFor();
  assert.equal(await callbackPanel.getByText('Synthetic caller',{exact:true}).count(),0,'Today must not show the caller name.');
  assert.equal(await callbackPanel.getByText('+233200000099',{exact:true}).count(),0,'Today must not show the caller phone number.');
  const overdueLink=callbackPanel.getByRole('link',{name:'Call after the workshop assessment'});
  await overdueLink.click();
  await page.getByRole('region',{name:'Request details'}).waitFor();
  const requestLocation=new URL(page.url());
  assert.equal(requestLocation.searchParams.get('request'),data.items[0].id,'Today must open the exact due request.');
  assert.equal(requestLocation.searchParams.get('filter'),'overdue','The request queue filter must be preserved.');
  await page.getByRole('region',{name:'Request details'}).getByText('Synthetic caller',{exact:true}).waitFor();
  console.log('PASS: Today loaded the overdue callback from real PostgreSQL/API data without exposing contact details and opened its filtered request.');
  const initialHistory=await context.request.get(`${origin}/api/v1/sites/${runtime.siteId}/service-requests/${data.items[0].id}/contacts`);assert.equal(initialHistory.status(),200);assert.equal((await initialHistory.json()).items.length,0);
  let lostContact=false,contactCommand=null;
  await page.route(`**/api/v1/sites/${runtime.siteId}/service-requests/*/contacts`,async route=>{
    if(route.request().method()==='POST'&&!lostContact){contactCommand=route.request().headers()['idempotency-key'];assert(contactCommand);const response=await route.fetch();assert.equal(response.status(),200,await response.text());lostContact=true;return route.abort('failed');}
    if(route.request().method()==='POST')assert.equal(route.request().headers()['idempotency-key'],contactCommand);
    return route.continue();
  });
  await page.getByRole('region',{name:'Request details'}).getByText(/Responsible: Synthetic/).waitFor();
  await page.getByLabel('Show requests').selectOption('mine');
  await page.getByRole('button',{name:'Synthetic caller'}).waitFor();
  await page.getByRole('button',{name:'Change responsible person'}).click();
  await page.getByLabel('Synthetic browser-peer').check();
  await page.getByLabel('Reason for the change').fill('Synthetic transfer');
  await page.getByRole('button',{name:'Save responsibility'}).click();
  await page.getByRole('region',{name:'Request details'}).getByText('Responsible: Synthetic browser-peer').waitFor();
  await page.getByRole('button',{name:'Change responsible person'}).click();
  await page.getByLabel('No one assigned').check();
  await page.getByLabel('Reason for the change').fill('Synthetic handover');
  await page.getByRole('button',{name:'Save responsibility'}).click();
  await page.getByRole('region',{name:'Request details'}).getByText('Responsible: Not assigned').waitFor();
  await page.getByLabel('Show requests').selectOption('all');
  await page.getByRole('button',{name:'Close request',exact:true}).click();
  await page.locator('form').filter({has:page.getByRole('button',{name:'Close request',exact:true})}).getByLabel('Reason',{exact:true}).fill('Synthetic caller confirmed the concern was resolved.');
  const closeResponse=page.waitForResponse(response=>response.url().endsWith('/close')&&response.request().method()==='POST');
  await page.getByRole('button',{name:'Close request',exact:true}).click();
  assert.equal((await closeResponse).status(),200);
  await page.getByText('Status: Closed',{exact:true}).waitFor();
  await page.getByLabel('Show requests').selectOption('closed');
  await page.getByRole('button',{name:'Synthetic caller'}).waitFor();
  await page.getByRole('button',{name:'Reopen request',exact:true}).click();
  await page.locator('form').filter({has:page.getByRole('button',{name:'Reopen request',exact:true})}).getByLabel('Reason',{exact:true}).fill('Synthetic caller confirmed the concern returned.');
  const reopenResponse=page.waitForResponse(response=>response.url().endsWith('/reopen')&&response.request().method()==='POST');
  await page.getByRole('button',{name:'Reopen request',exact:true}).click();
  assert.equal((await reopenResponse).status(),200);
  await page.getByText('Status: Open',{exact:true}).waitFor();
  await page.getByText('Synthetic caller confirmed the concern returned.').waitFor();
  await page.getByLabel('Show requests').selectOption('all');
  await page.getByLabel('Notes').fill('Synthetic call');
  await page.getByLabel('Next action').fill('Call again');
  await page.getByRole('button',{name:'Save contact'}).click();
  await page.getByRole('button',{name:'Retry saved contact'}).waitFor();
  await page.reload();await page.getByRole('region',{name:'Request details'}).waitFor();
  await page.getByRole('button',{name:'Retry saved contact'}).click();
  await page.getByText('Synthetic call',{exact:true}).waitFor();
  await page.unroute(`**/api/v1/sites/${runtime.siteId}/service-requests/*/contacts`);
  await page.getByRole('button',{name:/Correct this entry recorded/}).click();
  const correction=page.locator('form').filter({has:page.getByRole('heading',{name:'Correct contact entry'})});
  await correction.getByLabel('Corrected notes').fill('Synthetic corrected call');
  await correction.getByLabel('Reason for correction').fill('Synthetic correction reason');
  let lostCorrection=false,correctionCommand=null;
  await page.route(`**/api/v1/sites/${runtime.siteId}/service-requests/*/contact-corrections`,async route=>{
    if(route.request().method()==='POST'&&!lostCorrection){correctionCommand=route.request().headers()['idempotency-key'];assert(correctionCommand);const response=await route.fetch();assert.equal(response.status(),200,await response.text());lostCorrection=true;return route.abort('failed');}
    if(route.request().method()==='POST')assert.equal(route.request().headers()['idempotency-key'],correctionCommand);
    return route.continue();
  });
  await correction.getByRole('button',{name:'Save correction'}).click();
  await page.getByRole('button',{name:'Retry saved correction'}).waitFor();
  await page.reload();await page.getByRole('region',{name:'Request details'}).waitFor();
  await page.getByRole('button',{name:'Retry saved correction'}).click();
  await page.getByText('Synthetic corrected call',{exact:true}).waitFor();
  await page.getByText('A correction was recorded for this entry.').waitFor();
  await page.unroute(`**/api/v1/sites/${runtime.siteId}/service-requests/*/contact-corrections`);
  const contactHistory=await context.request.get(`${origin}/api/v1/sites/${runtime.siteId}/service-requests/${data.items[0].id}/contacts?pageSize=50`);assert.equal(contactHistory.status(),200);const historyResult=await contactHistory.json();assert.equal(historyResult.totalCount,2,'A response-loss retry must keep one contact and one correction.');
  await page.getByRole('button',{name:'Link an existing job'}).click();
  await page.getByRole('radio',{name:new RegExp(job.reference)}).check();
  await page.getByLabel('I checked that this is the correct vehicle, client and visit').check();
  await page.getByLabel('Reason for linking').fill('Synthetic matching visit');
  const linkResponse=page.waitForResponse(response=>response.url().endsWith('/link-job')&&response.request().method()==='POST');
  await page.getByRole('button',{name:'Link job',exact:true}).click();
  const linkedResponse=await linkResponse;assert.equal(linkedResponse.status(),200,await linkedResponse.text());
  const relatedResponse=await context.request.get(`${origin}/api/v1/sites/${runtime.siteId}/work-orders/${job.id}/service-requests`);
  assert.equal(relatedResponse.status(),200,await relatedResponse.text());
  const relatedData=await relatedResponse.json();
  assert(relatedData.items.some(item=>item.id===data.items[0].id),'A linked request must appear in the same-site work-order request list.');
  await page.getByRole('link',{name:'Open linked job'}).waitFor();
  await page.getByRole('link',{name:'Open linked job'}).click();
  await page.getByRole('heading',{name:'Related requests'}).waitFor();
  await page.getByText('Loading related requests…',{exact:true}).waitFor({state:'detached',timeout:15000});
  const relatedRequestLink=page.getByRole('link',{name:/^(View request|Open request to record customer contact)$/});
  if(await relatedRequestLink.count()!==1){console.error('Related request panel:',await page.locator('#related-requests-title').locator('..').innerText());console.error('Related request responses:',relatedResponses);}
  assert.equal(await relatedRequestLink.count(),1,'The current work-order role must have an accessible link to its canonical request.');
  await relatedRequestLink.click();
  await page.getByRole('heading',{name:'Request details'}).waitFor();
  await page.getByText('Synthetic call',{exact:true}).waitFor();
  await page.getByLabel('Show requests').selectOption('linked');
  await page.getByRole('button',{name:'Synthetic caller'}).waitFor();
  await page.getByRole('button',{name:'Correct job link'}).click();
  await page.getByLabel('Why is this link incorrect?').fill('Synthetic correction');
  await page.getByLabel('I checked that this request is linked to the wrong job').check();
  await page.getByRole('button',{name:'Remove incorrect link'}).click();
  await page.getByRole('link',{name:'Open linked job'}).waitFor({state:'detached'});
  await page.getByLabel('Show requests').selectOption('all');
  await page.getByRole('button',{name:'Synthetic caller'}).waitFor();
  await page.getByRole('button',{name:'New request'}).click();
  await page.getByLabel('What was reported?').fill('Synthetic new arrival');
  await page.getByLabel('Who contacted us?').fill('Synthetic second caller');
  await page.getByLabel('How are they connected to the visit?').selectOption('driver');
  await page.getByLabel('Vehicle details, if known').fill('Synthetic EV · SYN-456');
  await page.getByLabel('Paying client, if known').fill('Synthetic Second Client');
  await page.getByRole('button',{name:'Save request'}).click();
  await page.getByRole('link',{name:'Register a vehicle visit'}).click();
  await page.getByRole('heading',{name:'Confirm vehicle arrival and create job'}).waitFor();
  const arrivalContext=page.getByRole('region',{name:'From this customer request'});
  await arrivalContext.getByText('Synthetic new arrival',{exact:true}).waitFor();
  await arrivalContext.getByText('Synthetic second caller',{exact:false}).waitFor();
  await arrivalContext.getByText('Synthetic EV · SYN-456',{exact:true}).waitFor();
  await arrivalContext.getByText('Synthetic Second Client',{exact:true}).waitFor();
  await page.getByLabel('Paying client name').fill('Synthetic Second Client');
  await page.getByLabel('Vehicle owner name').fill('Synthetic Second Owner');
  await page.getByLabel('Visit contact name').fill('Synthetic Second Driver');
  await page.locator('#contact-phone').fill('+233200000001');
  await page.locator('#vehicle-vin').fill('WVWZZZ1JZXW778806');
  await page.getByLabel('Registration number').fill('SYN-456');
  await page.getByLabel('Make',{exact:true}).fill('Synthetic');
  await page.getByLabel('Model',{exact:true}).fill('EV');
  await page.getByLabel('Odometer reading in kilometres').fill('500');
  await page.getByLabel('Vehicle type for booking number').selectOption('EV');
  await page.getByRole('button',{name:'Save in this tab'}).click();
  let receptionCommand=null, dropped=false;
  await page.route('**/api/v1/sites/*/service-requests/*/reception',async route=>{
    if(!dropped){receptionCommand=route.request().headers()['idempotency-key'];const response=await route.fetch();assert.equal(response.status(),200,await response.text());dropped=true;return route.abort('failed');}
    assert.equal(route.request().headers()['idempotency-key'],receptionCommand);return route.continue();
  });
  await page.getByLabel('I confirmed the paying client, vehicle and visit match this request').check();
  await page.getByRole('button',{name:'Register visit for Operations review'}).click();
  await page.getByText(/The server could not be reached/).waitFor();
  await page.reload();
  await page.getByRole('button',{name:'Retry previous submission'}).click();
  await page.getByRole('heading',{name:'Related requests'}).waitFor();
  await page.getByRole('region',{name:'Related requests'}).getByText('Synthetic new arrival',{exact:true}).waitFor();
  const allJobs=await context.request.get(`${origin}/api/v1/sites/${runtime.siteId}/work-orders`);assert.equal(allJobs.status(),200);
  assert.equal((await allJobs.json()).pagination.totalItems,2,'The retry must not create another visit.');
  for(const width of [320,390,768,1440]) {await page.setViewportSize({width,height:900});await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));const d=await page.evaluate(()=>({client:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));assert.ok(d.scroll<=d.client,JSON.stringify({width,...d}));}
  const axe=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();assert.deepEqual(axe.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>n.target)})),[]);
  assert.deepEqual(errors,[]);console.log('PASS: real local API/PostgreSQL response-loss retry, contact, close/reopen history, four widths and automated accessibility');
} catch(error) {failed=true;console.error(error);} finally {
  for(const [name,resource] of [['context',context],['browser',browser],['vite',vite],['runtime',runtime]]) if(resource) try{await resource.close();}catch(error){failed=true;console.error(`Cleanup ${name} failed`,error);}
  if(failed)process.exitCode=1;
}

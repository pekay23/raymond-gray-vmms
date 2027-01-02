// node --import tsx scripts/enquiries-browser.mjs --run
// Local synthetic fixture only. No project database or messaging credentials.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {createServer as listener} from 'node:net';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {chromium} from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import {createServer} from 'vite';
import {startEvidenceBrowserRuntime} from '../apps/api/test/support/evidence-browser-runtime.ts';

if (!process.argv.includes('--run')) throw Error('Explicit --run is required.');
const pg=createRequire(new URL('../apps/api/package.json',import.meta.url))('pg');
const bin=name=>process.env.VMMS_PG_BIN?join(process.env.VMMS_PG_BIN,name):name;
const socket=listener();
await new Promise((ok,bad)=>socket.once('error',bad).listen(0,'127.0.0.1',ok));
const port=socket.address().port;
await new Promise((ok,bad)=>socket.close(error=>error?bad(error):ok()));
const dir=await mkdtemp(join(tmpdir(),'vmms-enquiries-'));
const data=join(dir,'data');
let started=false,runtime,vite,browser,context;
try {
  const secret=randomBytes(32).toString('hex');
  const passfile=join(dir,'pw');
  await writeFile(passfile,secret+'\n',{mode:0o600});
  execFileSync(bin('initdb'),['-D',data,'-A','scram-sha-256','--pwfile='+passfile,'-U','postgres'],{stdio:'ignore'});
  execFileSync(bin('pg_ctl'),['-D',data,'-l',join(dir,'log'),'-o','-h 127.0.0.1 -p '+port,'-w','start'],{stdio:'ignore'});
  started=true;
  const db=user=>'postgresql://'+user+':'+secret+'@127.0.0.1:'+port+'/postgres';
  const admin=new pg.Client({connectionString:db('postgres')});
  await admin.connect();
  try {
    await admin.query(`CREATE ROLE vmms_runtime LOGIN NOINHERIT NOBYPASSRLS PASSWORD '${secret}'`);
    await admin.query('CREATE ROLE vmms_evidence_worker NOLOGIN NOBYPASSRLS');
  } finally {await admin.end();}
  runtime=await startEvidenceBrowserRuntime({migrationDatabaseUrl:db('postgres'),runtimeDatabaseUrl:db('vmms_runtime'),webOrigin:'http://127.0.0.1:1'});
  vite=await createServer({root:resolve('apps/web'),configFile:resolve('apps/web/vite.config.ts'),server:{host:'127.0.0.1',port:0,proxy:{'/api':{target:runtime.apiOrigin,changeOrigin:false}}}});
  await vite.listen();
  const origin=new URL(vite.resolvedUrls.local[0]).origin;
  runtime.setWebOrigin(origin);
  browser=await chromium.launch({headless:true,channel:process.env.VMMS_BROWSER_CHANNEL||'chrome'});
  context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  context.setDefaultTimeout(10000);
  const client=context.request,session=origin+'/api/v1/session';
  assert.equal((await client.get(session)).status(),200);
  const csrf=async()=>decodeURIComponent((await context.cookies()).find(cookie=>cookie.name==='vmms_csrf').value);
  const {username,password}=runtime.actors.creator;
  assert.equal((await client.post(session,{headers:{Origin:origin,'X-CSRFToken':await csrf()},data:{username,password}})).status(),200);
  const site=origin+'/api/v1/sites/'+runtime.siteId;
  const page=await context.newPage();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const panel=page.getByRole('region',{name:'Customer enquiries'});
  const button=name=>panel.getByRole('button',{name,exact:true});
  const click=name=>button(name).click();
  const fill=(name,value)=>panel.getByLabel(name).fill(value);
  const visible=text=>panel.getByText(text).first().waitFor();
  async function checkLayout() {
    for (const width of [320,390,768,1440]) {
      await page.setViewportSize({width,height:900});
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const d=await page.evaluate(()=>({client:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
      if (d.scroll>d.client) console.log(await page.evaluate(()=>Array.from(document.querySelectorAll('body *')).filter(node=>node.getBoundingClientRect().right>document.documentElement.clientWidth).map(n=>[n.tagName,n.className,n.getBoundingClientRect().right]).slice(0,5)));
      assert.ok(d.scroll<=d.client,JSON.stringify({width,...d}));
    }
    const axe=await new AxeBuilder({page}).include('section[aria-label="Customer enquiries"]').withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
    assert.deepEqual(axe.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>n.target)})),[]);
  }
  const read=async path=>{
    const response=await client.get(site+path);
    assert.equal(response.status(),200);
    return response.json();
  };
  async function write(path,data) {
    const response=await client.post(site+path,{headers:{Origin:origin,'X-CSRFToken':await csrf(),'Idempotency-Key':randomUUID()},data});
    assert.equal(response.status(),200,await response.text());
    return response.json();
  }
  const initialJobs=(await read('/work-orders')).pagination.totalItems;
  let command;
  await page.route(site+'/enquiries',async route=>{
    if (route.request().method()!=='POST') return route.continue();
    const key=route.request().headers()['idempotency-key'];
    assert.ok(key);
    if (!command) {
      command=key;
      const result=await route.fetch();
      assert.equal(result.status(),200,await result.text());
      return route.abort('failed');
    }
    assert.equal(command,key);
    return route.continue();
  });
  await page.goto(origin+'/sites/'+runtime.siteId+'/requests');
  await click('New enquiry');
  await fill('Contact name, phone or identifier','+233000000000');
  await fill('Customer message or call notes','Synthetic phone greeting');
  await fill('Missing details or next step','Ask about vehicle');
  await fill('Follow-up due','2026-01-01T09:00');
  await checkLayout();
  await context.setOffline(true);
  await visible(/Offline\. Reconnect/);
  assert.ok(await button('Save enquiry').isDisabled());
  await context.setOffline(false);
  await click('Save enquiry');
  await click('Retry this submission');
  await visible(/Enquiry recorded/);
  await visible(/Overdue/);
  await page.unroute(site+'/enquiries');
  const open=await read('/enquiries');
  assert.equal(open.total,1);
  assert.equal(open.items[0].assignedTo,runtime.actors.creator.id);
  assert.equal((await read('/service-requests')).totalCount,0);
  await click('Add correspondence');
  await panel.getByLabel('Enquiry channel').selectOption('email');
  await fill('Sender email','contact@example.invalid');
  await fill('Customer message or call notes','Email thread A · synthetic routine service');
  await click('Add correspondence');
  await visible('Enquiry updated.');
  const enquiry=await read('/enquiries/'+open.items[0].id);
  assert.deepEqual(enquiry.events.map(item=>item.channel),['email','phone']);
  await click('Close enquiry');
  await fill('Reason for this change','Stale closure must fail');
  await write('/enquiries/'+enquiry.id+'/contacts',{channel:'phone',contactIdentifier:'+233000000000',message:'Customer changed visit preference',expectedVersion:enquiry.version});
  await click('Close enquiry');
  await visible('Review the latest enquiry before making another change.');
  await click('Return to review');
  await visible('Customer changed visit preference');
  await click('Reassign follow-up');
  await panel.getByLabel('New follow-up owner').selectOption(runtime.actors.advisor.id);
  await fill('Reason for this change','Hand over to service advisor');
  await click('Reassign follow-up');
  await visible('Enquiry updated.');
  assert.equal((await read('/enquiries/'+enquiry.id)).assignedTo,runtime.actors.advisor.id);
  await click('Take responsibility');
  await click('Take responsibility');
  await visible('Enquiry updated.');
  await click('Create draft request');
  await panel.getByLabel('Requested service').selectOption('routine-maintenance');
  await fill('Service concern','Synthetic routine service');
  await fill('Reported vehicle','Synthetic fleet vehicle');
  await fill('Reported paying client','Synthetic fleet');
  await panel.getByLabel('I checked for an existing request').check();
  await checkLayout();
  await click('Create draft request');
  await visible(/Saved against RG-/);
  await checkLayout();
  const requests=await read('/service-requests');
  assert.equal(requests.totalCount,1);
  const draft=requests.items[0];
  assert.equal(draft.reportedClient,'Synthetic fleet');
  assert.equal(draft.reference,(await read('/enquiries/'+enquiry.id)).reference);
  await click('Back to enquiries');
  await click('New enquiry');
  await fill('Contact name, phone or identifier','Other caller');
  await fill('Customer message or call notes','Synthetic second contact');
  await click('Save enquiry');
  await visible(/Enquiry recorded/);
  await click('Close enquiry');
  await fill('Reason for this change','Unconverted, no further contact requested');
  await click('Close enquiry');
  await visible(/Reason for closure/);
  await click('Reopen enquiry');
  await fill('Reason for this change','Caller supplied matching request');
  await click('Reopen enquiry');
  await visible('Enquiry updated.');
  await click('Create draft request');
  await panel.getByLabel('Requested service').selectOption('routine-maintenance');
  await fill('Service concern','Same customer switched channel');
  await fill('Reported phone','+233 000 000 000');
  await panel.getByLabel('I checked for an existing request').check();
  await click('Create draft request');
  await visible(/An open request has the same service and contact/);
  assert.ok(await panel.getByLabel(/If the same contact/).isEnabled());
  assert.equal((await read('/service-requests')).totalCount,1);
  await click('Cancel');
  await click('Link existing request');
  await panel.getByRole('radio').check();
  await panel.getByLabel('I verified the customer').check();
  await fill('Reason for this change','Same verified vehicle and enquiry');
  await click('Link existing request');
  await visible(/Saved against RG-/);
  await click('Back to enquiries');
  await click('Enquiry report');
  await panel.getByLabel('First contact channel').selectOption('phone');
  await panel.getByLabel('Enquiry status').selectOption('linked');
  await click('Apply report filters');
  await visible(/Enquiries 2 · Overdue 1/);
  await checkLayout();
  await click('Show enquiry queue');
  await panel.getByLabel('Show enquiries by status').selectOption('linked');
  await click('Review enquiry from Other caller');
  await click('View linked request');
  await page.getByText('Request reference '+draft.reference,{exact:true}).waitFor();
  const linked=await read('/enquiries?status=linked');
  assert.equal(linked.total,2);
  assert.ok(linked.items.every(item=>item.requestId===draft.id));
  assert.equal((await read('/service-requests')).totalCount,1);
  assert.equal((await read('/work-orders')).pagination.totalItems,initialJobs);
  const prepare=page.getByRole('button',{name:'Prepare secure owner link'});
  assert.equal(await prepare.count(),0);
  await write('/service-requests/'+draft.id+'/reception',{
    expectedVersion:draft.version,reason:'Synthetic visit confirmed',
    intake:{
      client:{kind:'new',partyKind:'organisation',name:'Synthetic Client',phone:'',email:''},
      owner:{kind:'new',partyKind:'person',name:'Synthetic Owner',phone:'',email:''},
      visitContact:{kind:'new',name:'Synthetic Driver',phone:'+233200000000',email:''},
      vehicle:{kind:'new',vin:'WVWZZZ1JZXW778802',registration:'SYN-123',make:'Synthetic',model:'EV',variant:'',powertrain:'Battery'},
      odometerKm:100,socPercent:50,powertrainClass:'EV',warrantyStatus:'unknown',warrantyConfirmationNote:'',complaint:'Synthetic complaint',
    },
  });
  await page.goto(origin+'/sites/'+runtime.siteId+'/requests?request='+draft.id);
  await prepare.click();
  const handoff=page.getByRole('form',{name:'Prepare secure owner link'});
  await handoff.getByLabel('Verified owner account ID').fill(randomUUID());
  await handoff.getByLabel('Work order vehicle ID').fill(randomUUID());
  await handoff.getByLabel('Accepted evidence ID').fill(randomUUID());
  await handoff.getByLabel('Summary for the owner').fill('Synthetic owner-safe summary');
  await handoff.getByRole('checkbox').check();
  await handoff.getByRole('button',{name:'Issue one-time owner link'}).click();
  await handoff.getByText('Owner access approval is required.').waitFor();
  assert.equal(await page.getByLabel('Secure owner link',{exact:true}).count(),0);
  // Grant the isolated synthetic actor only after proving that job ownership alone is insufficient.
  const ownerAccountId=randomUUID(),evidenceId=randomUUID();
  const fixture=new pg.Client({connectionString:db('postgres').replace(/\/postgres$/,'/'+runtime.databaseName)});
  await fixture.connect();
  let vehicleId;
  try {
    const linkedOrder=await fixture.query(`SELECT w.organisation_id,w.vehicle_id FROM work_orders w JOIN service_requests r ON r.work_order_id=w.id
      WHERE r.id=$1 AND r.site_id=$2 AND w.site_id=r.site_id AND w.organisation_id=r.organisation_id`,[draft.id,runtime.siteId]);
    assert.equal(linkedOrder.rowCount,1);
    vehicleId=linkedOrder.rows[0].vehicle_id;
    const org=linkedOrder.rows[0].organisation_id,actor=runtime.actors.creator.id,siteId=runtime.siteId;
    await fixture.query(`INSERT INTO evidence_records(id,organisation_id,site_id,scan_state,sha256,media_type,size_bytes,created_by,purpose_kind,display_name,declared_media_type,quarantine_key,accepted_key)
      VALUES($1,$2,$3,'accepted',$4,'application/pdf',128,$5,'legacy','synthetic-owner-approval.pdf','application/pdf',$6,$7)`,
      [evidenceId,org,siteId,'a'.repeat(64),actor,`quarantine/${org}/${siteId}/${evidenceId}`,`accepted/${org}/${siteId}/${evidenceId}`]);
    await fixture.query(`INSERT INTO evidence_scan_attempts(id,organisation_id,site_id,evidence_id,attempt_no,verdict,scanned_sha256,engine,engine_version,detail_code,scanned_at)
      VALUES($1,$2,$3,$4,1,'clean',$5,'synthetic-test','1','clean',now())`,[randomUUID(),org,siteId,evidenceId,'a'.repeat(64)]);
    await fixture.query(`INSERT INTO vehicle_owner_accounts(id,organisation_id,issuer,subject) VALUES($1,$2,'https://synthetic.invalid','synthetic-owner')`,[ownerAccountId,org]);
    await fixture.query(`INSERT INTO staff_authority_grants
      (id,organisation_id,site_id,staff_user_id,capability,grant_revision,granted_by,basis_reference,valid_from,valid_until)
      VALUES($1,$2,$3,$4,'payment.verify',1,$4,'Synthetic verification form only',now()-interval '1 minute',now()+interval '1 hour')`,
      [randomUUID(),org,siteId,actor]);
    await fixture.query(`INSERT INTO owner_access_approver_grants(id,organisation_id,site_id,staff_user_id,capability,granted_by,evidence_record_id,reason,valid_from,valid_until)
      VALUES($1,$2,$3,$4,'vehicle-owner-access.manage',$4,$5,'Synthetic browser proof',now()-interval '1 minute',now()+interval '1 day')`,
      [randomUUID(),org,siteId,actor,evidenceId]);
  } finally {await fixture.end();}
  await write('/vehicles/'+vehicleId+'/owner-access/approve',{expectedVersion:0,ownerAccountId,evidenceRecordId:evidenceId,reason:'Synthetic browser proof'});
  await handoff.getByLabel('Verified owner account ID').fill(ownerAccountId);
  await handoff.getByLabel('Work order vehicle ID').fill(vehicleId);
  await handoff.getByLabel('Accepted evidence ID').fill(evidenceId);
  await handoff.getByRole('button',{name:'Issue one-time owner link'}).click();
  const shown=page.getByLabel('Secure owner link',{exact:true});
  const link=new URL(await shown.inputValue());
  assert.equal(link.origin,origin);
  assert.equal(link.search,'?audience=owner');
  assert.ok(/^#request-continuation=[A-Za-z0-9_-]{43}$/.test(link.hash));
  assert.ok(!await page.evaluate(value=>JSON.stringify([localStorage,sessionStorage]).includes(value),link.hash.split('=')[1]));
  await page.getByRole('button',{name:'Dismiss owner link'}).click();
  assert.equal(await shown.count(),0);
  await page.goto(origin+'/sites/'+runtime.siteId+'/vehicle-billing');
  await page.getByLabel('Action',{exact:true}).selectOption('verify');
  const method=page.locator('select[name="methodCategory"]');
  assert.equal(await method.inputValue(),'mobile-money');
  assert.match(await method.locator('option:checked').innerText(),/MTN MoMo/);
  await method.selectOption('bank-transfer');
  assert.equal(await method.inputValue(),'bank-transfer');
  await page.getByText(/A screenshot alone is insufficient/).waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS: synthetic PostgreSQL and Chrome, response loss, offline, stale conflict, owner access denial and issuance, payment preferences without submitting, assignment, correspondence, duplicate prevention, promotion, closure, linking, management reporting, four widths and automated accessibility.');
} finally {
  for (const resource of [context,browser,vite,runtime]) {
    if (resource) await resource.close().catch(error=>{console.error(error);process.exitCode=1;});
  }
  if (started) execFileSync(bin('pg_ctl'),['-D',data,'-m','fast','-w','stop'],{stdio:'ignore'});
  await rm(dir,{recursive:true,force:true});
}

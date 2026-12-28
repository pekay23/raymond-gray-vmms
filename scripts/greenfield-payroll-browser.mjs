import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile,readdir } from 'node:fs/promises';

const require=createRequire(new URL('../apps/web/package.json',import.meta.url));
const {chromium}=require('playwright');
const origin=new URL(process.env.VMMS_WEB_URL||'http://127.0.0.1:5199');
assert(['127.0.0.1','localhost','[::1]'].includes(origin.hostname),'Use a loopback development server.');
const browser=await chromium.launch({headless:true,...(process.env.CHROME_EXECUTABLE?{executablePath:process.env.CHROME_EXECUTABLE}:{channel:'chrome'})});
const site='10000000-0000-4000-8000-000000000001',actor='10000000-0000-4000-8000-000000000002';
const templates={};
const dir=new URL('../docs/import/greenfield/v1/',import.meta.url);
for(const file of (await readdir(dir)).filter(f=>f.endsWith('.csv')))
 templates[file.slice(0,-4)]=(await readFile(new URL(file,dir),'utf8')).trim();
const context=await browser.newContext({viewport:{width:375,height:850}});
let posted,csvApplied;const proposals=[];
await context.route('**/api/v1/**',async route=>{
 const req=route.request(),path=new URL(req.url()).pathname;
 let body={},status=200;
 if(path.endsWith('/owner/session'))body={authenticated:false};
 else if(path.endsWith('/session'))body={authenticated:true,user:{id:actor,displayName:'Synthetic reviewer'},
  sites:[{id:site,name:'Synthetic site',code:'QA',timeZone:'Africa/Accra',canWrite:true,roleCodes:['finance-billing']}]};
 else if(path.endsWith('/vehicle-payroll/actions'))body={actions:['payroll.policy.prepare','payroll.policy.approve']};
 else if(path.endsWith('/vehicle-payroll/workspace'))body={periods:[],policies:[{id:actor,scheme:'workshop',approved_id:null}],rosters:[],contributions:[],adjustments:[],calculations:[]};
 else if(path.endsWith('/policy-proposals')&&req.method()==='POST'){
  proposals.push({body:req.postDataJSON(),key:req.headers()['idempotency-key']});body={proposalId:actor,revision:1,state:'draft'};
 }
 else if(path.includes('/policy-proposals/')&&path.endsWith('/approval')){
  posted={body:req.postDataJSON(),key:req.headers()['idempotency-key']};body={policyId:site,proposalId:actor,state:'approved'};
 }
 else if(path.endsWith('/greenfield-csv/templates'))body={templates};
 else if(path.endsWith('/greenfield-csv/preview'))body={rows:[{line:2,externalId:'P1',valid:true,errors:[],digest:'a'.repeat(64)}]};
 else if(path.endsWith('/greenfield-csv/apply')){csvApplied=req.postDataJSON();body={id:actor,state:'created'};}
 else status=403;
 await route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
});
try {
 const page=await context.newPage();
 await page.goto(new URL('/sites/'+site+'/csv-import',origin).href);
 await page.getByRole('heading',{name:'CSV and manual entry'}).waitFor();
 const downloadPromise=page.waitForEvent('download');
 await page.getByRole('button',{name:'Download CSV template'}).click();
 const download=await downloadPromise;
 assert.equal(download.suggestedFilename(),'parties.csv');
 const downloaded=await readFile(await download.path(),'utf8');
 assert.equal(downloaded.trim(),templates.parties);

 await page.getByLabel('CSV content or manual entry').fill(templates.parties+'\nP1,organisation,Example Motors,,,EX01');
 await page.getByRole('button',{name:'Validate without importing'}).click();
 await page.getByRole('button',{name:'Import this row'}).click();
 await page.getByText('created · '+actor).waitFor();
 await page.goto(new URL('/sites/'+site+'/vehicle-payroll',origin).href);
 await page.getByRole('heading',{name:'Vehicle payroll'}).waitFor();
 await page.getByText('policies · 1').click();
 await page.getByLabel('Payroll action').selectOption({label:'Approve payroll policy'});
 await page.getByLabel('Proposal UUID').fill(actor);
 await page.getByLabel('Review reason').fill('Reviewed fixture');
 await page.getByRole('button',{name:'Save',exact:true}).click();
 await page.locator('#workspace-main').getByText('Record saved.',{exact:true}).waitFor();
 await page.getByText('Saved record details',{exact:true}).click();
 await page.getByText(/"state": "approved"/).waitFor();
 assert.deepEqual(posted.body,{reason:'Reviewed fixture'});
 assert.match(posted.key,/^[0-9a-f-]{36}$/);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
 console.log('Fresh CSV and payroll review browser checks passed at 375px.');

 // Actual form submission, validation and layout on mobile and desktop with synthetic intercepted APIs.
 for(const width of [375,1440]){
  await page.setViewportSize({width,height:850});
  await page.goto(new URL('/sites/'+site+'/vehicle-payroll',origin).href);
  await page.getByRole('heading',{name:'Vehicle payroll'}).waitFor();
  await page.getByLabel('Payroll action').selectOption({label:'Propose payroll policy'});
  const form=page.getByRole('heading',{name:'Propose payroll policy'}).locator('..');
  const field=(name)=>form.locator('[name="'+name+'"]');
  await field('scheme').selectOption('workshop');
  await field('currency').fill('GHS');
  await field('from').fill('2027-01-01');
  await field('until').fill('2027-12-31');
  await field('servicing').fill('100');
  await field('repair').fill('200');
  await field('mixed').selectOption('excluded');
  await field('base').fill('150000');await field('cap').fill('400000');
  await field('technicianMaxTotal').fill('550001');
  await field('managerBase').fill('1500000');await field('managerCap').fill('2000000');
  await field('managerMaxTotal').fill('3000000');
  await field('basis').fill('Fictional browser proposal');
  const prior=proposals.length;
  await form.getByRole('button',{name:'Save',exact:true}).click();
  await form.getByText(/Technician maximum total must be at least/).waitFor();
  assert.equal(proposals.length,prior);
  await field('technicianMaxTotal').fill('500000');
  await field('managerMaxTotal').fill('3500001');
  await form.getByRole('button',{name:'Save',exact:true}).click();
  await form.getByText(/Manager maximum total must be at least/).waitFor();
  assert.equal(proposals.length,prior);
  await field('managerMaxTotal').fill('3000000');
  await form.getByRole('button',{name:'Save',exact:true}).click();
  await form.getByText('Saved record details',{exact:true}).click();
  await form.getByText(/"state": "draft"/).waitFor();
  assert.equal(proposals.length,prior+1);
  const sent=proposals.at(-1);
  assert.deepEqual(sent.body,{scheme:'workshop',basisReference:'Fictional browser proposal',content:{
   currency:'GHS',effectiveFrom:'2027-01-01',effectiveUntil:'2027-12-31',servicingContributionMinor:'100',repairContributionMinor:'200',mixedWorkRule:'excluded',
   technicianBaseMinor:'150000',technicianTopUpCapMinor:'400000',technicianMaxTotalMinor:'500000',managerBaseMinor:'1500000',managerTopUpCapMinor:'2000000',managerMaxTotalMinor:'3000000'}});
  assert.match(sent.key,/^[0-9a-f-]{36}$/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
  console.log('Synthetic payroll proposal form validates and submits explicit max totals at '+width+'px.');
 }
 await page.goto(new URL('/sites/'+site+'/csv-import',origin).href);
 await page.getByRole('heading',{name:'CSV and manual entry'}).waitFor();
 await page.getByLabel('Record type').selectOption('payroll-policies');
 assert.ok(templates['payroll-policies'].endsWith('technician_max_total_minor,manager_max_total_minor'));
 const policyCsv=templates['payroll-policies']+'\nDEMO-BROWSER,workshop,GHS,2027-01-01,,100,200,excluded,150000,400000,1500000,2000000,Fictional browser example,500000,3000000';
 await page.getByLabel('CSV content or manual entry').fill(policyCsv);
 await page.getByRole('button',{name:'Validate without importing'}).click();
 await page.getByRole('button',{name:'Import this row'}).click();
 await page.getByText('created · '+actor).waitFor();
 assert.equal(csvApplied.kind,'payroll-policies');assert.equal(csvApplied.csv,policyCsv);
 console.log('Synthetic CSV browser forwards explicit maximum-total fields for validation and import.');

}finally{await context.close();await browser.close();}

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require=createRequire(new URL('../apps/web/package.json',import.meta.url));
const {chromium}=require('playwright');
const root=new URL('../apps/web/',import.meta.url);
const server=spawn(new URL('node_modules/.bin/vite',root).pathname,['--host','127.0.0.1','--port','5197','--strictPort'],{cwd:root.pathname,stdio:'pipe'});
const origin='http://127.0.0.1:5197';
const site='00000000-0000-4000-8000-000000000001',id='00000000-0000-4000-8000-000000000002';
let browser;
try{
 for(let i=0;i<100;i++){try{if((await fetch(origin)).ok)break;}catch{/* Retry until the local server is ready. */} await new Promise(r=>setTimeout(r,100));}
 browser=await chromium.launch({headless:true,...(process.env.VMMS_BROWSER_EXECUTABLE?{executablePath:process.env.VMMS_BROWSER_EXECUTABLE}:{})});
 const page=await browser.newPage({viewport:{width:390,height:844}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 let binding,draft,account;
 const item={id,version:1,requestKind:'repair-maintenance',vehicleSource:'unknown',shippingReference:null,concern:'Synthetic breakdown',
  reportedContact:null,reportedContactName:'Synthetic breakdown',reportedContactPhone:null,reportedContactRelationship:'unknown',reportedVehicle:null,
  reportedClient:null,nextAction:null,callbackDueAt:null,assignedTo:null,assignedToName:null,assigneeActive:null};
 await page.route('**/api/v1/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  let data;
  if(path==='/api/v1/owner/session')data={authenticated:false};
  else if(path==='/api/v1/session')data={authenticated:true,user:{id,displayName:'Synthetic staff'},sites:[{id:site,name:'Synthetic site',code:'TEST',timeZone:'Africa/Accra',canWrite:true,roleCodes:['service-advisor']}]};
  else if(path.endsWith('/service-requests'))data={items:[item],page:1,totalPages:1,totalCount:1};
  else if(path.endsWith('/service-requests/'+id))data={...item,status:'open',sourceChannel:'test',workOrderId:null};
  else if(path.endsWith('/contacts'))data={items:[],page:1,totalPages:1};
  else if(path.endsWith('/status-history'))data={items:[],page:1,totalPages:1};
  else if(path.endsWith('/insurer-payer')){binding=route.request().postDataJSON();data={id,version:1};}
  else if(path.endsWith('/service-catchment/policy-drafts')){draft=route.request().postDataJSON();data={id,version:1};}
  else if(path.endsWith('/service-catchment/accounts')){account=route.request().postDataJSON();data={id,version:1};}
  else if(path.endsWith('/service-catchment/policies'))data={items:[]};
  else if(path.endsWith('/service-catchment/requests/'+id))data={request:{id,case_id:null,version:null,state:null},quotes:[],progress:[],reviews:[],actuals:[]};
  else data={items:[],page:1,totalPages:1,totalCount:0};
  await route.fulfill({json:data});
 });
 await page.goto(origin+'/sites/'+site+'/requests');
 await page.getByRole('button',{name:'Synthetic breakdown'}).click({timeout:5000});
 await page.getByRole('button',{name:'Service area and recovery'}).click();
 await page.getByText('No quotation recorded').waitFor();
 await page.getByText('Location review',{exact:true}).click();
 await page.getByLabel('Latitude',{exact:true}).fill('0');
 await page.getByLabel('Longitude',{exact:true}).fill('0');
 await page.getByRole('img',{name:'Local coordinate map centred on selected pin'}).waitFor();
 await page.getByText('Record an authorised action',{exact:true}).click();
 await page.locator('select').filter({has:page.locator('option[value="insurer-payer"]')}).selectOption('insurer-payer');
 await page.getByLabel('Existing authorised insurer access ID').fill(id);
 await page.getByLabel('Reason',{exact:true}).last().fill('Synthetic binding');
 await page.getByRole('button',{name:'Record action'}).click();
 await page.waitForFunction(()=>true);
 for(let i=0;i<50&&!binding;i++)await new Promise(r=>setTimeout(r,100));
 assert.deepEqual(binding,{accessId:id,reason:'Synthetic binding'});
 await page.getByText('Catchment and tariff policies',{exact:true}).click();
 await page.getByText('No policies have been proposed.').waitFor();
 await page.getByLabel('Reference latitude').fill('0');
 await page.getByLabel('Reference longitude').fill('0');
 await page.getByRole('img',{name:'Proposed reference point and 40 kilometre catchment schematic'}).waitFor();
 await page.getByRole('button',{name:'Add weekly window'}).click();
 await page.getByLabel('Start',{exact:true}).fill('09:00');
 await page.getByLabel('End',{exact:true}).fill('17:00');
 await page.getByRole('button',{name:'Save incomplete draft'}).click();
 for(let i=0;i<50&&!draft;i++)await new Promise(r=>setTimeout(r,100));
 assert.equal(draft?.kind,'zone');
 assert.deepEqual(draft?.editorState.hours.weekly,[{day:1,startMinute:540,endMinute:1020}]);
 await page.getByLabel('Policy type').selectOption('tariff');
 await page.getByLabel('Base charge (GHS)').fill('12.34');
 await page.getByRole('button',{name:'Save incomplete draft'}).click();
 for(let i=0;i<50&&draft?.kind!=='tariff';i++)await new Promise(r=>setTimeout(r,100));
 assert.equal(draft?.editorState.v.base,'12.34');
 await page.getByText('Account, membership and route administration',{exact:true}).click();
 await page.getByLabel('Canonical customer party ID').fill(id);
 await page.getByLabel('Canonical vehicle ID').fill(id);
 await page.getByLabel('Verified registered address').fill('Synthetic address');
 await page.getByLabel('Verified Accra-based account').selectOption('no');
 await page.getByLabel('Accepted evidence ID',{exact:true}).fill(id);
 await page.getByText('Account, membership and route administration',{exact:true}).locator('..').getByLabel('Reason',{exact:true}).fill('Synthetic verification');
 await page.getByText('Account, membership and route administration',{exact:true}).locator('..').getByRole('button',{name:'Record action'}).click();
 for(let i=0;i<50&&!account;i++)await new Promise(r=>setTimeout(r,100));
 assert.deepEqual(account,{partyId:id,vehicleId:id,registeredAddress:'Synthetic address',accraBased:false,evidenceId:id,reason:'Synthetic verification'});
 assert.deepEqual(errors,[]);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
 console.log('Mobile recovery, policy draft hours, tariff and structured account editor passed with synthetic API responses.');
}finally{await browser?.close();server.kill();}

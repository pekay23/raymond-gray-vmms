import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {resolve} from 'node:path';
const require=createRequire(resolve('apps/web/package.json'));
const {chromium}=require('playwright');
const origin='http://127.0.0.1:5199';
const server=spawn(resolve('apps/web/node_modules/.bin/vite'),['--host','127.0.0.1','--port','5199'],{cwd:resolve('apps/web'),stdio:'ignore'});
const site='10000000-0000-4000-8000-000000000002',admin='10000000-0000-4000-8000-000000000013',target='10000000-0000-4000-8000-000000000014',placement='10000000-0000-4000-8000-000000000024';
let browser;
try{
 for(let i=0;i<100;i++){try{if((await fetch(origin)).ok)break;}catch{ /* Vite is still starting. */ }await delay(100);}
 browser=await chromium.launch({headless:true});
 for(const viewport of [{width:1440,height:900},{width:375,height:812}]){
  const context=await browser.newContext({viewport,serviceWorkers:'block'}),page=await context.newPage();
  let current={staffUserId:target,displayName:'Synthetic Switch',placementId:placement,revision:1,roleCode:'head-service-centre'},posts=0;
  await context.route('**/api/v1/**',route=>route.fulfill({status:404,json:{error:{code:'NOT_STUBBED',message:'Unavailable'}}}));
  await page.route('**/api/v1/session',route=>route.fulfill({json:{authenticated:true,user:{id:admin,displayName:'Synthetic Admin'},sites:[{id:site,name:'Synthetic Site',code:'SYN',timeZone:'Africa/Accra',canWrite:true,roleCodes:['system-administrator']}]}}));
  await page.route('**/api/v1/owner/session',route=>route.fulfill({json:{authenticated:false}}));
  await page.route('**/staff/organogram*',route=>route.fulfill({json:{roleSwitchAvailable:true,roles:[],placements:[],staff:[],page:1,pageSize:50,totalCount:0,totalPages:0,staffTotalCount:0,staffTotalPages:0}}));
  await page.route('**/staff/test-role-switch',async route=>{
   if(route.request().method()==='POST'){
    const body=route.request().postDataJSON();assert.match(route.request().headers()['idempotency-key'],/^[0-9a-f-]{36}$/i);
    assert.equal(body.expectedPlacementId,placement);assert.equal(body.expectedVersion,current.revision);
    current={...current,roleCode:body.toRole,revision:current.revision+1};posts++;
   }
   await route.fulfill({json:current});
  });
  page.on('dialog',dialog=>dialog.accept());
  await page.goto(origin+'/sites/'+site+'/staff?audience=staff');
  await page.getByRole('heading',{name:'Staging test account role'}).waitFor();
  const layout=await page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
  assert.ok(layout.scroll<=layout.width+1);
  await page.locator('section').filter({has:page.getByRole('heading',{name:'Staging test account role'})}).getByLabel('Reason',{exact:true}).fill('Synthetic approved switch');
  await page.getByRole('button',{name:'Switch to System Administrator'}).click();
  await page.getByRole('button',{name:'Switch to Head of Service Centre'}).waitFor();
  await page.locator('section').filter({has:page.getByRole('heading',{name:'Staging test account role'})}).getByLabel('Reason',{exact:true}).fill('Synthetic approved return');
  await page.getByRole('button',{name:'Switch to Head of Service Centre'}).click();
  await page.getByRole('button',{name:'Switch to System Administrator'}).waitFor();
  assert.equal(posts,2);await context.close();
  process.stdout.write('Role switch browser '+viewport.width+'px passed\n');
 }
}finally{await browser?.close();server.kill('SIGTERM');}

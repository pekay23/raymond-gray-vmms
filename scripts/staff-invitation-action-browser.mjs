import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require=createRequire(new URL('../apps/web/package.json',import.meta.url));
const {chromium}=require('playwright');
const root=new URL('../apps/web/',import.meta.url),origin='http://127.0.0.1:5198';
const server=spawn(new URL('node_modules/.bin/vite',root).pathname,['--host','127.0.0.1','--port','5198','--strictPort'],{cwd:root.pathname,stdio:'pipe'});
const id='00000000-0000-4000-8000-000000000001',site='00000000-0000-4000-8000-000000000002';
let browser,submitted;
try{
 for(let i=0;i<100;i++){try{if((await fetch(origin)).ok)break;}catch{/* Retry until the local server is ready. */}await new Promise(r=>setTimeout(r,100));}
 browser=await chromium.launch({headless:true,...(process.env.VMMS_BROWSER_EXECUTABLE?{executablePath:process.env.VMMS_BROWSER_EXECUTABLE}:{})});
 const page=await browser.newPage({viewport:{width:390,height:844}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/api/v1/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  let data={items:[],page:1,totalPages:1};
  if(path==='/api/v1/session')data={authenticated:true,user:{id,displayName:'Synthetic Operator'},sites:[{id:site,name:'Synthetic site',code:'TEST',timeZone:'Africa/Accra',canWrite:true,roleCodes:['vmms-operator']}]};
  else if(path==='/api/v1/owner/session')data={authenticated:false};
  else if(path.endsWith('/invitation-action')){
   submitted=route.request().postDataJSON();
   assert.match(route.request().headers()['idempotency-key'],/^[0-9a-f-]{36}$/);
   data={id,actionId:id,revision:4};
  }else if(path.endsWith('/staff/account-provisioning-requests'))data={requests:[{id,email:'synthetic@example.test',displayName:'Synthetic Employee',
   siteAccess:'read-only',state:'invitation-issued',remoteState:'invitation_sent',revision:3,createdAt:'2026-01-01T00:00:00Z'}],page:1,pageSize:25,totalCount:1,totalPages:1};
  await route.fulfill({json:data});
 });
 await page.goto(origin+'/sites/'+site+'/staff/accounts');
 await page.getByText('Manage invitation',{exact:true}).click();
 const panel=page.locator('details').filter({hasText:'Manage invitation'});
 await panel.locator('select').selectOption('cancel');
 await panel.locator('textarea').fill('Synthetic cancellation');
 await page.getByRole('button',{name:'Queue action'}).click();
 for(let i=0;i<50&&!submitted;i++)await new Promise(r=>setTimeout(r,100));
 assert.deepEqual(submitted,{action:'cancel',expectedVersion:3,reason:'Synthetic cancellation'});
 assert.deepEqual(errors,[]);
 console.log('Mobile Operator invitation action UI passed with synthetic responses.');
}finally{await browser?.close();server.kill();}

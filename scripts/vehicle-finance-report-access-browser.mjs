import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { resolve } from 'node:path';

const siteId='10000000-0000-4000-8000-000000000002';
const userId='10000000-0000-4000-8000-000000000013';
const vite=await createServer({root:resolve('apps/web'),configFile:resolve('apps/web/vite.config.ts'),
  server:{host:'127.0.0.1',port:0},logLevel:'error'});
await vite.listen();
const browser=await chromium.launch({headless:true,channel:'chrome'});
try {
  const context=await browser.newContext({serviceWorkers:'block'});
  let allowed=false;
  const json=(route,status,body)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
  await context.route('**/api/v1/**',route=>json(route,404,{error:{code:'NOT_STUBBED',message:'Not configured'}}));
  await context.route('**/api/v1/session',route=>json(route,200,{authenticated:true,user:{id:userId,displayName:'Synthetic Head'},
    sites:[{id:siteId,name:'Synthetic Site',code:'SYN',timeZone:'Africa/Accra',canWrite:true,roleCodes:['head-service-centre']}]}));
  await context.route('**/api/v1/owner/session',route=>json(route,200,{authenticated:false}));
  await context.route(`**/api/v1/sites/${siteId}/vehicle-finance-report`,route=>allowed
    ?json(route,200,{ageBasis:'invoice-issued-date',items:[{currency:'GHS',invoiceCount:1,invoicedMinor:'10000',
      allocatedMinor:'5000',outstandingMinor:'5000',outstandingOver30DaysMinor:'0',verifiedPaymentMinor:'5000'}]})
    :json(route,403,{error:{code:'FINANCE_REPORT_GRANT_REQUIRED',message:'Current reporting and invoice-read grants are required.'}}));
  const page=await context.newPage();
  await page.goto(vite.resolvedUrls.local[0]+`sites/${siteId}/vehicle-finance-report?audience=staff`);
  await page.getByRole('heading',{name:'Finance access required'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Try again'}).count(),0);
  allowed=true;
  await page.reload();
  await page.getByRole('heading',{name:'GHS'}).waitFor();
  await page.getByText('GH₵100.00',{exact:true}).waitFor();
  assert.equal(await page.getByText('GH₵50.00',{exact:true}).count(),3);
  await page.getByText('GH₵0.00',{exact:true}).waitFor();
  assert.equal(await page.getByText(/minor units/).count(),0);
  assert.equal(await page.getByRole('heading',{name:'Finance access required'}).count(),0);
  console.log('Finance report access denial and authorised display passed with synthetic responses.');
  await context.close();
} finally { await browser.close(); await vite.close(); }

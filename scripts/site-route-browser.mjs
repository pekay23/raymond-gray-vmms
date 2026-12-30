import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const siteId = '3b46c7a1-d5d1-43c4-8ccf-4a2e8c4257e9';
const site = {id:siteId,name:'Raymond Gray Accra',code:'ACC',timeZone:'Africa/Accra',canWrite:true,roleCodes:['service-advisor']};
const vite = await createServer({root:resolve('apps/web'),configFile:resolve('apps/web/vite.config.ts'),server:{host:'127.0.0.1',port:0}});
let browser;
try {
 await vite.listen();
 const origin = new URL(vite.resolvedUrls.local[0]).origin;
 browser = await chromium.launch({headless:true,channel:process.env.VMMS_BROWSER_CHANNEL || 'chrome'});
 for (const width of [375,1280]) {
  const context = await browser.newContext({viewport:{width,height:850},timezoneId:'America/New_York'});
  await context.route('**/api/**',async route=>{
   const path=new URL(route.request().url()).pathname;
   if(path==='/api/v1/owner/session') return route.fulfill({json:{authenticated:false}});
   if(path==='/api/v1/session') return route.fulfill({json:{authenticated:true,user:{id:'10000000-0000-4000-8000-000000000001',displayName:'Synthetic Advisor'},sites:[site]}});
   return route.fulfill({status:403,json:{message:'Synthetic test only'}});
  });
  const page=await context.newPage();
  await page.clock.install({time:new Date('2026-07-01T12:30:00Z')});
  page.setDefaultTimeout(8000);
  page.on("pageerror",error=>console.error("PAGE ERROR",error.message));
  await page.goto(origin+'/sites/'+siteId+'/intake?source=test#visit');
  try { await page.getByRole('heading',{name:'Register a vehicle visit',exact:true}).waitFor(); } catch (error) { console.error('URL',page.url(),'BODY', (await page.locator('body').innerText()).slice(0,1000)); throw error; }
  assert.equal(new URL(page.url()).pathname,'/sites/raymond-gray-accra/intake');
  assert.equal(new URL(page.url()).search,'?source=test');
  assert.equal(new URL(page.url()).hash,'#visit');
  assert.equal(await page.getByRole('heading',{name:'Register a vehicle visit',exact:true}).count(),1);
  assert.equal(await page.getByRole('heading',{level:1}).count(),1);
  const sidebar=page.locator('#workspace-navigation');
  assert.equal(await sidebar.getByText('Raymond Gray Accra',{exact:true}).count(),1);
  assert.equal(await sidebar.getByText('Service Advisor',{exact:true}).count(),1);
  assert.equal(await page.getByText('Register a vehicle visit for operations review.',{exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.equal(await page.getByLabel('Service centre time 12:30 · UTC+0').count(),1);
  if(width < 900) await page.getByRole('button',{name:'Open navigation menu'}).click();
  await sidebar.getByRole('link',{name:'Today',exact:true}).click();
  await page.getByRole('heading',{name:'Today',exact:true}).waitFor();
  assert.equal(new URL(page.url()).pathname,'/sites/raymond-gray-accra/today');
  assert.equal(await page.getByRole('heading',{level:1}).count(),1);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await context.close();
 }
 console.log('PASS legacy redirect, readable address, title deduplication and mobile/desktop containment');
} finally {await browser?.close();await vite.close();}

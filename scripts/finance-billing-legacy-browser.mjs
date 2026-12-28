import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
const origin=new URL(process.env.VMMS_LOCAL_ORIGIN??'');assert.equal(origin.hostname,'127.0.0.1');
const accounts=JSON.parse(await readFile(process.env.VMMS_LOCAL_ACCOUNTS,'utf8'));
const finance=Object.values(accounts).find(a=>a.roleCode==='finance-billing');assert(finance);
const browser=await chromium.launch({headless:true,channel:'chrome'});
try {
 const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
 await context.route('**/*',r=>new URL(r.request().url()).origin===origin.origin?r.continue():r.abort());
 const page=await context.newPage();page.setDefaultTimeout(8000);page.on('pageerror',e=>console.error('Page error:',e.message));
 page.on('response',r=>{if(r.url().includes('/vehicle-billing/records/'))throw Error('Legacy workspace should use its authorised summary.');});
 page.on('console',m=>{if(m.type()==='error')console.error('Console:',m.text().slice(0,400));});
 await page.goto(origin.origin+'/__local-sign-in');
 await page.getByLabel('Staff account').selectOption(finance.username);
 await page.getByLabel('Password').fill(finance.password);
 await page.getByRole('button',{name:'Sign in locally'}).click();
 await page.waitForURL(origin.origin+'/');
 await page.goto(origin.origin+'/sites/aa5672d4-e03e-4325-92c9-0e7d0dc72cb9/vehicle-billing');
 try {await page.getByLabel('Current roles').getByText('Finance / Billing').waitFor();} catch(e){console.error('Page:',(await page.locator('body').innerText()).slice(0,1800));throw e;}
 await page.getByRole('heading',{name:'Billing workspace'}).waitFor();
 for(const [link,heading] of [[/TEST-INV-1/,'TEST-INV-1'],[/Approved labour/,'Approved labour'],[/Payment Allocation recorded/,'Payment'],[/TEST-RCT-1/,'TEST-RCT-1']]) {
  const target=page.getByRole('link',{name:link}).first();
  if(!await target.count()&&heading==='Payment')await page.getByRole('link',{name:/^Payment /}).first().click();
  else await target.click();
  await page.getByRole('heading',{name:heading,exact:true}).waitFor();
  await page.getByText('Showing the available workspace summary.',{exact:false}).waitFor();
  await page.getByRole('link',{name:'Billing workspace'}).click();
 }
 console.log('Existing workspace invoice, charge, payment and receipt summary links passed.');
} finally {await browser.close();}

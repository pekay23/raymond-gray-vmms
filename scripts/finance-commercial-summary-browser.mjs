import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
const origin=new URL(process.env.VMMS_LOCAL_ORIGIN??'');
assert.equal(origin.hostname,'127.0.0.1');assert.equal(origin.protocol,'http:');
const accounts=JSON.parse(await readFile(process.env.VMMS_LOCAL_ACCOUNTS,'utf8'));
const finance=Object.values(accounts).find(a=>a.roleCode==='finance-billing');assert(finance);
const browser=await chromium.launch({headless:true,channel:'chrome'});
try {
 const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
 await context.route('**/*',r=>new URL(r.request().url()).origin===origin.origin?r.continue():r.abort());
 const page=await context.newPage(),errors=[];page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin.origin+'/?audience=staff');
 await page.getByRole('button',{name:'Continue to secure sign-in'}).click();
 await page.getByLabel('Staff account').selectOption(finance.username);
 await page.getByLabel('Password').fill(finance.password);
 await page.getByRole('button',{name:'Sign in locally'}).click();
 await page.getByLabel('Current roles').getByText('Finance / Billing').waitFor();
 const site=new URL(page.url()).pathname.match(/\/sites\/([^/]+)/)?.[1];assert(site);
 await page.goto(origin.origin+'/sites/'+site+'/vehicle-payer-statements');
 await page.getByRole('heading',{name:'Payer statements'}).waitFor();
 const select=page.locator('select').first();await select.waitFor();
 const value=await select.locator('option').nth(1).getAttribute('value');assert(value);
 await select.selectOption(value);
 await page.getByRole('button',{name:'Export CSV'}).waitFor();
 assert.match(await page.locator('main').innerText(),/Closing balance/);
 await page.goto(origin.origin+'/sites/'+site+'/vehicle-finance-report');
 await page.getByRole('button',{name:'Review receivables detail'}).click();
 await page.getByRole('heading',{name:'Outstanding by invoice age'}).waitFor();
 await page.getByRole('heading',{name:'Monthly activity'}).waitFor();
 const workspace=await page.evaluate(async site=>(await fetch('/api/v1/sites/'+site+'/vehicle-billing/workspace')).json(),site);
 const order=workspace.invoices.find(i=>i.state==='issued')?.workOrderId;assert(order);
 const response=await context.request.get(origin.origin+'/api/v1/sites/'+site+'/vehicle-billing/work-orders/'+order);
 assert.equal(response.status(),200);
 const result=await response.json();assert(result.invoices.length);
 // The Finance account has no work-order workspace access. Verify its denial through the real UI.
 await page.goto(origin.origin+'/sites/'+site+'/work-orders/'+order);
 await page.waitForURL('**/today');
 for(const width of [320,390,1024]){
  await page.setViewportSize({width,height:844});
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 }
 assert.deepEqual(errors,[]);
 console.log('Payer statement, receivables detail, work-order billing API and responsive layout passed.');
} finally {await browser.close();}

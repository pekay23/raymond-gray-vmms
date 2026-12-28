import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
const origin=new URL(process.env.VMMS_LOCAL_ORIGIN??'');
assert.equal(origin.hostname,'127.0.0.1');assert.equal(origin.protocol,'http:');
const accounts=JSON.parse(await readFile(process.env.VMMS_LOCAL_ACCOUNTS,'utf8'));
const finance=Object.values(accounts).find(a=>a.roleCode==='finance-billing');
assert(finance);
const browser=await chromium.launch({headless:true,channel:'chrome'});
try {
 const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
 await context.route('**/*',r=>new URL(r.request().url()).origin===origin.origin?r.continue():r.abort());
 const page=await context.newPage(),errors=[];
page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin.origin+'/?audience=staff');
 await page.getByRole('button',{name:'Continue to secure sign-in'}).click();
 await page.getByLabel('Staff account').selectOption(finance.username);
 await page.getByLabel('Password').fill(finance.password);
 await page.getByRole('button',{name:'Sign in locally'}).click();
 await page.getByLabel('Current roles').getByText('Finance / Billing').waitFor();
 await page.getByRole('link',{name:'Open finance overview'}).click();
 await page.getByRole('heading',{name:'Vehicle finance overview'}).waitFor();
 await page.getByText('GH₵1,050.00',{exact:true}).waitFor();
 await page.getByText('GH₵750.00',{exact:true}).first().waitFor();
 await page.getByRole('button',{name:'Open navigation menu'}).click();
 if(!await page.locator('details[open] > summary[aria-label="More sections"]').count()) await page.locator('summary[aria-label="More sections"]').click();
 await page.getByRole('link',{name:'Billing workspace'}).click({timeout:8000});
 await page.getByRole('heading',{name:'Billing workspace'}).waitFor();
 await page.getByText('TEST-INV-1',{exact:false}).waitFor();
 await page.getByText('TEST-INV-2',{exact:false}).waitFor();
 await page.getByLabel('Action',{exact:true}).selectOption('allocate');
 await page.getByLabel('Verified payment ID').waitFor();
 await page.getByLabel('Current invoice version').waitFor();
 await page.getByText(/Receipt TEST-RCT-1/).waitFor();
 await page.getByRole('button',{name:'Open navigation menu'}).count().then(async count=>{
  if(count) await page.getByRole('button',{name:'Open navigation menu'}).click();
 });
 if(!await page.locator('details[open] > summary[aria-label="More sections"]').count())
  await page.locator('summary[aria-label="More sections"]').click();
 await page.getByRole('link',{name:'Financial documents'}).click();
 await page.getByRole('heading',{name:'Financial documents'}).waitFor();
 const pdfs=page.getByRole('link',{name:'Download PDF'});
 await pdfs.first().waitFor();
 assert.equal(await pdfs.count(),3);
 for(const link of await pdfs.all()) {
  const response=await context.request.get(new URL(await link.getAttribute('href'),origin).href);
  assert.equal(response.status(),200);
  assert.equal((await response.body()).subarray(0,5).toString(),'%PDF-');
 }
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
 assert.deepEqual(errors,[]);
 console.log('Finance / Billing: overview, two synthetic invoices, allocation form, three PDF downloads and 390px layout passed. No financial actions submitted.');
} finally { await browser.close(); }

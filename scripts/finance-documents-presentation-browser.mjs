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
 const page=await context.newPage(),errors=[];page.setDefaultTimeout(12000);
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin.origin+'/?audience=staff');
 await page.getByRole('button',{name:'Continue to secure sign-in'}).click();
 await page.getByLabel('Staff account').selectOption(finance.username);
 await page.getByLabel('Password').fill(finance.password);
 await page.getByRole('button',{name:'Sign in locally'}).click();
 await page.getByLabel('Current roles').getByText('Finance / Billing').waitFor();
 await page.getByRole('button',{name:'Open navigation menu'}).click();
 if(!await page.locator('details[open] > summary[aria-label="More sections"]').count())
  await page.locator('summary[aria-label="More sections"]').click();
 await page.getByRole('link',{name:'Financial documents'}).click();
 await page.getByRole('heading',{name:'Financial documents'}).waitFor();
 const review=page.locator('article').filter({has:page.getByText(/Invoice (document|TEST-INV)/)}).first();
 await review.locator('summary').click();
 await review.getByText('Net amount',{exact:true}).waitFor();
 const content=await review.innerText();
 assert.match(content,/GH₵[\d,]+\.\d{2}/);
 assert.doesNotMatch(content,/net Minor|source Id|profile Id|contact Id|\b[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\b/i);
 await review.getByRole('link',{name:'View issued invoice'}).waitFor();
 await page.getByLabel('Document action').selectOption('document');
 const form=page.locator('form').filter({has:page.getByText('Complete document action',{exact:true})});
 await form.waitFor();
 const labels=await form.locator('select option').allTextContents();
 assert.doesNotMatch(labels.join(' '),/\b[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\b/i);
 assert(labels.some(x=>x.includes('Invoice TEST-INV')));
 await form.getByLabel('Approved legal profile').waitFor();
 await form.getByLabel('Approved billing contact').waitFor();
 await form.getByLabel('Net amount in document currency').waitFor();
 for(const width of [320,390,582,1024]){
  await page.setViewportSize({width,height:854});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const dimensions=await page.evaluate(()=>({viewport:innerWidth,content:document.documentElement.scrollWidth}));
  assert(dimensions.content<=dimensions.viewport,JSON.stringify(dimensions));
 }
 assert.deepEqual(errors,[]);
 console.log('Financial document summaries, currency formatting, invoice link, absence of raw IDs and responsive widths passed.');
} finally {await browser.close();}

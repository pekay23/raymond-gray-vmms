import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
const origin=new URL(process.env.VMMS_LOCAL_ORIGIN??'');
assert.equal(origin.hostname,'127.0.0.1');assert.equal(origin.protocol,'http:');
const accounts=JSON.parse(await readFile(process.env.VMMS_LOCAL_ACCOUNTS,'utf8'));
const finance=Object.values(accounts).find(a=>a.roleCode==='finance-billing');assert(finance);
const browser=await chromium.launch({headless:true,channel:'chrome'});
try {
 const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
 await context.route('**/*',r=>new URL(r.request().url()).origin===origin.origin?r.continue():r.abort());
 const page=await context.newPage(),errors=[];page.setDefaultTimeout(10000);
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
 await page.getByRole('link',{name:'Billing workspace'}).click();
 await page.getByRole('heading',{name:'Billing workspace'}).waitFor();
 await page.getByRole('heading',{name:'Financial actions'}).waitFor();
 await page.getByLabel('Action',{exact:true}).selectOption('verify');
 const currency=page.locator('select[name="currency"]');
 await currency.waitFor();
 assert.equal(await currency.inputValue(),'GHS');
 assert((await currency.locator('option').count())>1);
 await currency.selectOption('USD');
 assert.equal(await currency.inputValue(),'USD');
 await page.getByLabel('Action',{exact:true}).selectOption('');
 const positions=await page.evaluate(()=>[...document.querySelectorAll('h2')].map(x=>x.textContent));
 assert(positions.indexOf('Financial actions')<positions.indexOf('Invoices'));
 await page.getByRole('link',{name:/TEST-INV-1/}).click();
 try {await page.getByRole('heading',{name:'TEST-INV-1'}).waitFor();} catch(e){console.error('Detail page:',(await page.locator('main').innerText()).slice(0,1800));throw e;}
 await page.getByRole('heading',{name:'Invoice charges'}).waitFor();
 const pdf=page.getByRole('link',{name:'Download branded PDF'});await pdf.waitFor();
 const response=await context.request.get(new URL(await pdf.getAttribute('href'),origin).href);
 assert.equal(response.status(),200);assert.equal((await response.body()).subarray(0,5).toString(),'%PDF-');
 await page.getByRole('link',{name:'Approved charge'}).first().click();
 await page.getByText('Approval reference',{exact:true}).waitFor();
 await context.grantPermissions(['clipboard-read','clipboard-write']);
 await page.getByText('Record references',{exact:true}).click();
 const staffCopy=page.getByRole('button',{name:'Copy full Approved by staff ID'});
 await staffCopy.waitFor();
 const short=await page.locator('code[title]').filter({hasText:/^[0-9a-f]{8}$/}).count();
 assert(short>0);
 await staffCopy.click();
 assert.match(await page.evaluate(()=>navigator.clipboard.readText()),/^[0-9a-f]{8}-[0-9a-f-]{27}$/i);
 await page.getByRole('link',{name:'Billing workspace'}).click();
 await page.getByRole('link',{name:/Bank transfer payment/i}).click();
 await page.getByText('External reference',{exact:true}).waitFor();
 await page.getByRole('link',{name:'Payment allocation'}).click();
 await page.getByRole('link',{name:'Issued invoice'}).click();
 await page.getByRole('link',{name:'Payment receipt'}).click();
 await page.getByRole('heading',{name:'TEST-RCT-1'}).waitFor();
 await page.getByRole('link',{name:'Download branded PDF'}).waitFor();
 for(const width of [320,390,582,1024]){
  await page.setViewportSize({width,height:854});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const layout=await page.evaluate(()=>({width:window.innerWidth,scroll:document.documentElement.scrollWidth,
   outside:[...document.querySelectorAll('body *')].filter(e=>e.getBoundingClientRect().right>window.innerWidth+1)
    .slice(0,8).map(e=>[e.tagName,e.className,e.getBoundingClientRect().right])}));
  assert(layout.scroll<=layout.width,'Overflow at '+width+': '+JSON.stringify(layout));
 }
 assert.deepEqual(errors,[]);
 console.log('Clickable invoice, charge, payment, allocation and receipt details, branded PDF, action placement and responsive layout passed.');
} finally {await browser.close();}

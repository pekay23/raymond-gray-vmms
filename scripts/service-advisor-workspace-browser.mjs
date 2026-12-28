import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {chromium} from 'playwright';

const origin=new URL(process.env.VMMS_LOCAL_ORIGIN??'');
assert.equal(origin.hostname,'127.0.0.1');
assert.equal(origin.protocol,'http:');
assert(origin.port);
const accounts=JSON.parse(await readFile(process.env.VMMS_LOCAL_ACCOUNTS,'utf8'));
const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
const checks=[];
try {
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin.origin?route.continue():route.abort());
  const page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin.origin+'/?audience=staff');
  await page.getByRole('button',{name:'Continue to secure sign-in'}).click();
  await page.getByLabel('Staff account').selectOption(accounts.advisor.username);
  await page.getByLabel('Password').fill(accounts.advisor.password);
  await page.getByRole('button',{name:'Sign in locally'}).click();
  await page.getByLabel('Current roles').getByText('Service Advisor').waitFor();
  checks.push('Active Service Advisor role shown beside workspace');
  await page.getByRole('link',{name:'Start intake'}).waitFor();
  await page.getByRole('link',{name:'Open work orders'}).click();
  await page.getByRole('region',{name:'All work orders at this service centre'}).getByRole('link').first().click();
  await page.getByRole('heading',{name:'Customer concerns'}).waitFor();
  await page.getByRole('heading',{name:'Proposed work scope'}).waitFor();
  await page.getByRole('heading',{name:'Workshop findings'}).waitFor();
  assert.equal(await page.getByRole('region',{name:'Operations review'}).count(),0);
  assert.equal(await page.getByRole('button',{name:'Record finding'}).count(),0);
  await page.getByRole('button',{name:'Add concern'}).click();
  await page.getByLabel("Customer's wording").waitFor();
  await page.locator('#complaint-form').getByRole('button',{name:'Close form'}).click();
  checks.push('Advisor job shows customer concerns, scope and findings with no technical sign-off controls');
  for(const width of [320,390,768,1440]){
    await page.setViewportSize({width,height:900});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'Horizontal overflow at '+width);
  }
  checks.push('No horizontal overflow at 320, 390, 768 and 1440 pixels');
  assert.deepEqual(errors,[]);
  const dir=resolve('docs/verification/service-advisor-workspace');
  await mkdir(dir,{recursive:true});
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:dir+'/job.png',fullPage:true});
  await writeFile(dir+'/browser-results.json',JSON.stringify({recordedAt:new Date().toISOString(),result:'PASS',checks,limitations:['Synthetic local account. No customer consent or production transactions were recorded.']},null,2)+'\n');
  console.log(checks.join('\n'));
} finally {await browser.close();}

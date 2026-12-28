import assert from 'node:assert/strict';
import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {chromium} from 'playwright';

const origin=new URL(process.env.VMMS_LOCAL_ORIGIN??'');
assert.equal(origin.hostname,'127.0.0.1');
assert.equal(origin.protocol,'http:');
assert(origin.port);
const account=JSON.parse(await readFile(process.env.VMMS_LOCAL_ACCOUNTS,'utf8')).qualityInspector;
assert(account);
const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
const checks=[];
try {
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin.origin?route.continue():route.abort());
  const page=await context.newPage();
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin.origin+'/?audience=staff');
  await page.getByRole('button',{name:'Continue to secure sign-in'}).click();
  await page.getByLabel('Staff account').selectOption(account.username);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button',{name:'Sign in locally'}).click();
  await page.getByRole('link',{name:'Open inspection report'}).first().waitFor();
  checks.push('Synthetic Quality Inspector sign-in and report navigation');
  assert.equal(await page.getByRole('link',{name:'Requests and callbacks'}).count(),0);
  await page.getByRole('link',{name:'Open inspection report'}).first().click();
  await page.getByRole('heading',{name:'Daily inspection report'}).waitFor();
  await page.getByText('No holds opened on this date.').waitFor();
  await page.getByText('No independent inspection decisions were recorded on this date.').waitFor();
  checks.push('Quality Inspector can read the daily report without a signing grant');
  for(const width of [320,390,768,1440]){
    await page.setViewportSize({width,height:900});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const overflow=await page.evaluate(()=>({width:document.documentElement.scrollWidth,viewport:window.innerWidth,
      elements:[...document.querySelectorAll('*')].filter(e=>e.getBoundingClientRect().right>window.innerWidth+1)
        .slice(0,8).map(e=>e.tagName+'.'+String(e.className).slice(0,100))}));
    assert(overflow.width<=overflow.viewport, 'Horizontal overflow at '+width+' '+JSON.stringify(overflow));
  }
  checks.push('No horizontal overflow at 320, 390, 768 and 1440 pixels');
  assert.deepEqual(errors,[]);
  checks.push('No uncaught page errors');
  const out=resolve('docs/verification/quality-inspector-workspace');
  await mkdir(out,{recursive:true});
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:out+'/daily-report.png',fullPage:true});
  await writeFile(out+'/browser-results.json',JSON.stringify({recordedAt:new Date().toISOString(),result:'PASS',checks,limitations:['Synthetic local session. No production identity, real inspection grant or staff UAT verified.']},null,2)+'\n');
  console.log(checks.join('\n'));
} finally {await browser.close();}

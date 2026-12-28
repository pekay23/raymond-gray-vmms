import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

const origin = new URL(process.env.VMMS_LOCAL_ORIGIN ?? '');
assert.equal(origin.hostname, '127.0.0.1');
assert.equal(origin.protocol, 'http:');
const accounts = JSON.parse(await readFile(process.env.VMMS_LOCAL_ACCOUNTS, 'utf8'));
const browser = await chromium.launch({headless:true, channel:'chrome'});
const checks = [];
try {
  const context = await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  await context.route('**/*', route => new URL(route.request().url()).origin === origin.origin ? route.continue() : route.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin.origin+'/?audience=staff');
  await page.getByRole('button',{name:'Continue to secure sign-in'}).click();
  await page.getByLabel('Staff account').selectOption(accounts.creator.username);
  await page.getByLabel('Password').fill(accounts.creator.password);
  await page.getByRole('button',{name:'Sign in locally'}).click();
  await page.getByLabel('Current roles').getByText('Head of Service Centre').waitFor();
  await page.getByRole('link',{name:'Open service history'}).waitFor();
  assert.equal(await page.getByRole('link',{name:/sales and PDI/i}).count(),0);
  checks.push('Head role and service history visible, pilot-excluded sales shortcut absent');
  const queue=page.getByRole('article',{name:'Checklist records to review'});
  await queue.waitFor();
  await page.getByRole('link',{name:/Review job/}).first().click();
  await page.getByRole('region',{name:'Current job step'}).waitFor();
  await page.getByRole('heading',{name:'Operations review',exact:true}).waitFor();
  checks.push('Job exposes Operations review and current next step');
  for (const width of [320,390,768,1440]) {
    await page.setViewportSize({width,height:900});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth), 'Overflow at '+width);
  }
  checks.push('No horizontal overflow at 320, 390, 768 and 1440 pixels');
  await page.goto(origin.origin+'/?audience=staff');
  await page.getByRole('link',{name:'Open overview'}).click();
  await page.getByRole('heading',{name:'Head overview'}).waitFor();
  await page.getByRole('link',{name:'View site activity'}).waitFor();
  await page.getByRole('link',{name:'Open staff messages'}).waitFor();
  await page.getByRole('link',{name:'View site activity'}).click();
  await page.getByRole('heading',{name:'Site activity'}).waitFor();
  checks.push('Overview links to site activity and staff messages');
  for (const width of [900,931,1024,1440]) {
    await page.setViewportSize({width,height:854});
    const layout=await page.locator('#workspace-primary-navigation').evaluate(nav=>{
      const bounds=nav.getBoundingClientRect();
      const links=[...nav.querySelectorAll('a')].filter(link=>link.getClientRects().length>0);
      const rects=links.map(link=>link.getBoundingClientRect());
      return {within:rects.every(r=>r.left>=bounds.left-1&&r.right<=bounds.right+1),
        ordered:rects.every((r,index)=>index===0||r.top>=rects[index-1].bottom-1),count:rects.length};
    });
    assert(layout.count>5&&layout.within&&layout.ordered,'Sidebar links must stay in one column at '+width);
  }
  checks.push('Sidebar links stay in one vertical column at desktop widths 900, 931, 1024 and 1440');
  assert.deepEqual(errors,[]);
  const dir=resolve('docs/verification/head-workspace');
  await mkdir(dir,{recursive:true});
  await writeFile(dir+'/browser-results.json',JSON.stringify({recordedAt:new Date().toISOString(),result:'PASS',checks,limitations:['Synthetic local account; no approval commands submitted.']},null,2)+'\n');
  console.log(checks.join('\n'));
} finally { await browser.close(); }

import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {chromium} from 'playwright';

const origin=new URL(process.env.VMMS_LOCAL_ORIGIN??'');
assert.equal(origin.hostname,'127.0.0.1');assert.equal(origin.protocol,'http:');
const accounts=JSON.parse(await readFile(process.env.VMMS_LOCAL_ACCOUNTS,'utf8'));
const learningRoles=new Set(['system-administrator','head-service-centre','ev-team-lead','ice-team-lead',
 'supervisor','technician-engineer-trainee','service-advisor','quality-inspector','parts-inventory',
 'warranty-customer-support','ev-hv-specialist']);
const browser=await chromium.launch({headless:true,channel:'chrome'});
const results=[];
try {
 for(const [name,account] of Object.entries(accounts)) {
  if(name==='peer'||name==='otherTenant')continue;
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  await context.route('**/*',r=>new URL(r.request().url()).origin===origin.origin?r.continue():r.abort());
  const page=await context.newPage();
  await page.goto(origin.origin+'/?audience=staff');
  await page.getByRole('button',{name:'Continue to secure sign-in'}).click();
  await page.getByLabel('Staff account').selectOption(account.username);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button',{name:'Sign in locally'}).click();
  await page.waitForURL(/\/sites\/[^/]+\//);
  const site=new URL(page.url()).pathname.split('/')[2];
  await page.locator('#workspace-primary-navigation').waitFor({state:'attached'});
  const role=account.roleCode,external=role.startsWith('partner-')||role==='vmms-operator';
  const links=page.locator('#workspace-primary-navigation a');
  const has=async path=>(await links.evaluateAll(els=>els.map(e=>e.getAttribute('href')))).includes('/sites/'+site+'/'+path);
  assert.equal(await has('my-employment'),!external,role+' personal employment');
  assert.equal(await has('attendance-clock'),!external,role+' attendance');
  assert.equal(await has('vehicle-learning'),learningRoles.has(role),role+' vehicle learning');
  if(!external) {
   const access=await context.request.get(origin.origin+'/api/v1/sites/'+site+'/workspace-access');
   assert.equal(access.status(),200,role+' access endpoint');
   const data=await access.json();
   if(data.financeOverview) await page.locator('#workspace-primary-navigation a[href="/sites/'+site+'/vehicle-finance-report"]').waitFor({state:'attached'});
   assert.equal(await has('vehicle-finance-report'),data.financeOverview,role+' finance overview');
   if(!learningRoles.has(role)) {
    const learning=await context.request.get(origin.origin+'/api/v1/sites/'+site+'/vehicle-learning/library');
    assert.equal(learning.status(),403,role+' learning API');
   }
  }
  await page.waitForLoadState('networkidle');
  results.push({role,links:(await links.evaluateAll(els=>els.map(e=>e.getAttribute('href'))))
   .filter(Boolean).map(href=>href.replace('/sites/'+site+'/',''))});
  await context.close();
  console.log('PASS '+role);
 }
 await mkdir('docs/verification',{recursive:true});
 await writeFile('docs/verification/workspace-role-navigation-review-2026-12-27.json',
  JSON.stringify({scope:'Synthetic local Chrome role navigation at 390px; links reflect fixture grants.',results},null,2)+'\n');
} finally {await browser.close();}

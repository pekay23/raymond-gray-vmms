// Synthetic site nominations only. No qualification or permit is issued.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {startEvidenceBrowserRuntime} from '../apps/api/test/support/evidence-browser-runtime.ts';
if(!process.argv.includes('--run')) {console.log('Opt-in synthetic browser proof only.');process.exit(0);}
let runtime,vite,browser;
try {
 runtime=await startEvidenceBrowserRuntime({migrationDatabaseUrl:process.env.MIGRATION_DATABASE_URL,
  runtimeDatabaseUrl:process.env.DATABASE_URL,webOrigin:'http://127.0.0.1:1'});
 vite=await createServer({root:resolve('apps/web'),configFile:resolve('apps/web/vite.config.ts'),
  server:{host:'127.0.0.1',port:0,proxy:{'/api':{target:runtime.apiOrigin,changeOrigin:false}}}});
 await vite.listen();const origin=new URL(vite.resolvedUrls.local[0]).origin;runtime.setWebOrigin(origin);
 browser=await chromium.launch({headless:true,...(process.env.VMMS_BROWSER_CHANNEL==='chromium'?{}:{channel:'chrome'})});
 async function login(actor){
  const ctx=await browser.newContext({serviceWorkers:'block'});
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  assert.equal((await ctx.request.get(origin+'/api/v1/session')).status(),200);
  const csrf=(await ctx.cookies()).find(c=>c.name==='vmms_csrf');assert(csrf);
  const response=await ctx.request.post(origin+'/api/v1/session',{headers:{Origin:origin,'X-CSRFToken':decodeURIComponent(csrf.value)},
   data:{username:actor.username,password:actor.password}});
  assert.equal(response.status(),200);return ctx;
 }
 const head=await login(runtime.actors.creator),worker=await login(runtime.actors.technician);
 const path='/api/v1/sites/'+runtime.siteId+'/hv-responsibilities';
 assert.equal((await worker.request.get(origin+path)).status(),403);
 const csrf=(await worker.cookies()).find(c=>c.name==='vmms_csrf');assert(csrf);
 const denied=await worker.request.post(origin+path,{headers:{Origin:origin,'X-CSRFToken':decodeURIComponent(csrf.value),
  'Idempotency-Key':crypto.randomUUID()},data:{staffId:runtime.actors.technician.id,responsibility:'assessor',
  expectedVersion:0,state:'nominated',scopeReference:'Synthetic scope',reason:'Synthetic denial'}});
 assert.equal(denied.status(),403);
 const page=await head.newPage();page.setDefaultTimeout(20000);
 await page.goto(origin+'/sites/'+runtime.siteId+'/hv-responsibilities');
 await page.getByRole('heading',{name:'HV responsibilities'}).waitFor();
 await page.getByLabel('Search staff').fill('Synthetic');
 const staff=page.getByLabel('Staff member');
 await staff.locator('option[value="'+runtime.actors.technician.id+'"]').waitFor({state:'attached'});
 await staff.selectOption(runtime.actors.technician.id);
 await page.getByLabel('Responsibility').selectOption('assessor');
 await page.getByLabel('Scope reference').fill('Synthetic assessment scope');
 await page.getByLabel('Reason',{exact:true}).fill('Synthetic nomination');
 await page.getByRole('button',{name:'Save nomination'}).click();
 await page.getByRole('button',{name:'Review or withdraw'}).waitFor();
 await page.getByRole('button',{name:'Review or withdraw'}).click();
 await page.getByLabel('Nomination status').selectOption('withdrawn');
 await page.getByLabel('Reason',{exact:true}).fill('Synthetic withdrawal');
 await page.getByRole('button',{name:'Save nomination'}).click();
 await page.getByRole('button',{name:'Review nomination'}).waitFor();
 await head.close();await worker.close();
 console.log('PASS scoped HV nomination and withdrawal, worker read/write denial in Chromium');
} finally {
 if(browser)await browser.close();if(vite)await vite.close();if(runtime)await runtime.close();
}

// Synthetic read-only invoice preview, with real PostgreSQL and Chromium.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { startEvidenceBrowserRuntime } from '../apps/api/test/support/evidence-browser-runtime.ts';
if (!process.argv.includes('--run')) { console.log('Opt-in disposable PostgreSQL proof.'); process.exit(0); }
let runtime, vite, browser;
try {
  runtime=await startEvidenceBrowserRuntime({includeAllRoles:true,migrationDatabaseUrl:process.env.MIGRATION_DATABASE_URL,
    runtimeDatabaseUrl:process.env.DATABASE_URL,webOrigin:'http://127.0.0.1:1'});
  const fixture=await runtime.seedInvoicePreviewForTest();
  vite=await createServer({root:resolve('apps/web'),configFile:resolve('apps/web/vite.config.ts'),
    server:{host:'127.0.0.1',port:0,proxy:{'/api':{target:runtime.apiOrigin,changeOrigin:false}}}});
  await vite.listen(); const origin=new URL(vite.resolvedUrls.local[0]).origin; runtime.setWebOrigin(origin);
  browser=await chromium.launch({headless:true,...(process.env.VMMS_BROWSER_CHANNEL==='chromium'?{}:{channel:'chrome'})});
  async function login(actor) {
    const ctx=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    await ctx.request.get(origin+'/api/v1/session');
    const csrf=(await ctx.cookies()).find(c=>c.name==='vmms_csrf'); assert(csrf);
    const response=await ctx.request.post(origin+'/api/v1/session',{headers:{Origin:origin,'X-CSRFToken':decodeURIComponent(csrf.value)},
      data:{username:actor.username,password:actor.password}});
    assert.equal(response.status(),200); return ctx;
  }
  const ctx=await login(fixture.actor), page=await ctx.newPage();
  const api=origin+'/api/v1/sites/'+runtime.siteId+'/vehicle-billing/invoice-preview/'+fixture.orderId;
  const response=await ctx.request.get(api); assert.equal(response.status(),200);
  const data=await response.json(); assert.equal(data.issuable,false); assert.equal(data.subtotalMinor,null);
  assert(data.blockers.some(b=>b.includes('already linked')));
  await page.goto(origin+'/sites/'+runtime.siteId+'/vehicle-billing/preview/'+fixture.orderId);
  await page.getByRole('heading',{name:'Preview — not an invoice'}).waitFor();
  await page.getByText('Needs attention').waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.emulateMedia({media:'print'});
  assert.equal(await page.getByRole('button',{name:'Print preview'}).isVisible(),false);
  assert.equal(await page.getByRole('heading',{name:'Preview — not an invoice'}).isVisible(),true);
  const denied=await login(runtime.actors.technician);
  assert.equal((await denied.request.get(api)).status(),403);
  console.log('PASS synthetic invoice preview: scoped grants, linked-charge blocker, mobile and print, technician denial');
} finally { await browser?.close(); await vite?.close(); await runtime?.close(); }

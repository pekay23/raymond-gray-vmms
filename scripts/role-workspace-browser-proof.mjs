// Read-only page and tenant-boundary checks against disposable synthetic PostgreSQL.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {startEvidenceBrowserRuntime} from '../apps/api/test/support/evidence-browser-runtime.ts';

if (!process.argv.includes('--run')) {
  console.log('Use --run with disposable loopback PostgreSQL.');
  process.exit(0);
}
let runtime, vite, browser;
const failures = [];
let pages = 0;
try {
  runtime = await startEvidenceBrowserRuntime({includeAllRoles:true,includeQualityInspector:true,
    includePartsInventory:true,migrationDatabaseUrl:process.env.MIGRATION_DATABASE_URL,
    runtimeDatabaseUrl:process.env.DATABASE_URL,webOrigin:'http://127.0.0.1:1'});
  vite = await createServer({root:resolve('apps/web'),configFile:resolve('apps/web/vite.config.ts'),
    server:{host:'127.0.0.1',port:0,hmr:false,watch:null,proxy:{'/api':{target:runtime.apiOrigin,changeOrigin:false}}}});
  await vite.listen();
  const origin = new URL(vite.resolvedUrls.local[0]).origin;
  runtime.setWebOrigin(origin);
  browser = await chromium.launch({headless:true,...(process.env.VMMS_BROWSER_CHANNEL==='chromium'?{}:{channel:'chrome'})});
  for (const actor of Object.values(runtime.actors)) {
    const ctx = await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    try {
      await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
      await ctx.request.get(origin+'/api/v1/session');
      const csrf=(await ctx.cookies()).find(c=>c.name==='vmms_csrf');
      assert(csrf);
      const login=await ctx.request.post(origin+'/api/v1/session',{headers:{Origin:origin,'X-CSRFToken':decodeURIComponent(csrf.value)},
        data:{username:actor.username,password:actor.password}});
      assert.equal(login.status(),200);
      const site=actor.id===runtime.actors.otherTenant.id?runtime.otherSiteId:runtime.siteId;
      const foreign=site===runtime.siteId?runtime.otherSiteId:runtime.siteId;
      const denied=await ctx.request.get(origin+'/api/v1/sites/'+foreign+'/g2-review-queue');
      assert([403,404].includes(denied.status()),'cross-tenant access must be denied');
      const page=await ctx.newPage();
      const errors=[];
      page.on('pageerror',error=>errors.push(error.message));
      await page.goto(origin+'/sites/'+site+'/today');
      try { await page.locator('main#workspace-main h1').first().waitFor({timeout:15000}); }
      catch(error) {
        failures.push({role:runtime.accountRoleCodes[actor.username],initial:true,error:error.message.split('\n')[0],pageErrors:errors});
        continue;
      }
      const links=await page.locator('nav#workspace-primary-navigation a[href]').evaluateAll(nodes=>
        [...new Set(nodes.map(node=>node.getAttribute('href')).filter(Boolean))]);
      assert(links.length>0,'expected workspace navigation');
      for (const href of links) {
        try {
          await page.goto(origin+href,{waitUntil:'domcontentloaded',timeout:60000});
          await page.locator('main#workspace-main h1').first().waitFor({timeout:15000});
          // Polling pages may never reach network idle. Wait for the rendered
          // workspace's loading states instead, then inspect its actual alerts.
          await page.waitForFunction(() => ![...document.querySelectorAll('main#workspace-main [role=status]')]
            .some(node => /^Loading\b/i.test(node.textContent?.trim() ?? '')), undefined, {timeout:15000});
          const alerts=await page.locator('main#workspace-main [role=alert]').allTextContents();
          if(alerts.length) failures.push({role:runtime.accountRoleCodes[actor.username],href,alerts});
          const legacyLinks=await page.locator('main#workspace-main a[href], nav#workspace-primary-navigation a[href]').evaluateAll(
            (links,siteId)=>links.map(link=>link.getAttribute('href')).filter(value=>value?.startsWith('/sites/'+siteId+'/')),site);
          if(legacyLinks.length) failures.push({role:runtime.accountRoleCodes[actor.username],href,legacyLinks});
          if(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+1))
            failures.push({role:runtime.accountRoleCodes[actor.username],href,overflow:true});
          pages++;
        } catch(error) {
          failures.push({role:runtime.accountRoleCodes[actor.username],href,error:error.message.split('\n')[0]});
        }
      }
      if(errors.length) failures.push({role:runtime.accountRoleCodes[actor.username],pageErrors:errors});
      console.log('CHECKED',runtime.accountRoleCodes[actor.username],links.length);
    } finally { await ctx.close(); }
  }
  console.log(JSON.stringify({accounts:Object.keys(runtime.actors).length,pages,failures},null,2));
  if(failures.length) process.exitCode=1;
} finally {
  await browser?.close();
  await vite?.close();
  await runtime?.close();
}

// Read-only navigation audit using the disposable PostgreSQL runtime.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {startEvidenceBrowserRuntime} from '../apps/api/test/support/evidence-browser-runtime.ts';

let runtime,vite,browser;
try {
 runtime=await startEvidenceBrowserRuntime({migrationDatabaseUrl:process.env.MIGRATION_DATABASE_URL,
  runtimeDatabaseUrl:process.env.DATABASE_URL,webOrigin:'http://127.0.0.1:1',
  includeAllRoles:true,includeQualityInspector:true,includePartsInventory:true});
 vite=await createServer({root:resolve('apps/web'),configFile:resolve('apps/web/vite.config.ts'),
  server:{host:'127.0.0.1',port:0,proxy:{'/api':{target:runtime.apiOrigin,changeOrigin:false}}}});
 await vite.listen();
 const origin=new URL(vite.resolvedUrls.local[0]).origin;
 runtime.setWebOrigin(origin);
 browser=await chromium.launch({headless:true,...(process.env.VMMS_BROWSER_CHANNEL==='chromium'?{}:{channel:'chrome'})});
 const failures=[],results=[];
 for(const [key,actor] of Object.entries(runtime.actors)){
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  try {
   await context.request.get(origin+'/api/v1/session');
   const csrf=(await context.cookies()).find(c=>c.name==='vmms_csrf');assert(csrf);
   const login=await context.request.post(origin+'/api/v1/session',{headers:{Origin:origin,'X-CSRFToken':decodeURIComponent(csrf.value)},
    data:{username:actor.username,password:actor.password}});
   assert.equal(login.status(),200);
   const session=await (await context.request.get(origin+'/api/v1/session')).json();
   const site=session.sites[0];assert(site);
   const page=await context.newPage();
   let errors=[];
   page.on('pageerror',()=>errors.push('page error'));
   page.on('response',r=>{if(r.url().includes('/api/v1/')&&r.status()>=400)errors.push('API '+r.status()+' '+new URL(r.url()).pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi,':id'));});
   await page.goto(origin+'/sites/'+site.id+'/today',{waitUntil:'domcontentloaded'});
   await page.locator('#workspace-navigation').waitFor({timeout:15000});
   const menu=page.getByRole('button',{name:'Open navigation menu'});
   if(await menu.isVisible())await menu.click();
   const more=page.locator('#workspace-primary-navigation summary').filter({hasText:'More sections'});
   if(await more.count())await more.click();
   const links=await page.locator('#workspace-primary-navigation a').evaluateAll(els=>
    [...new Set(els.map(a=>a.getAttribute('href')).filter(h=>h&&h.startsWith('/sites/')))]);
   // Include the landing page, then visit every advertised destination without submitting forms.
   const landing=new URL(page.url()).pathname;
   const paths=[...new Set([landing,...links])];
   for(const path of paths){
    errors=[];
    await page.goto(origin+path,{waitUntil:'domcontentloaded',timeout:20000});
    await page.locator('main#workspace-main').waitFor({timeout:15000});
    await page.waitForLoadState('networkidle',{timeout:10000});
    if(new URL(page.url()).pathname!==path) errors.push('Navigation redirected to '+new URL(page.url()).pathname.replace(site.id,':site'));
    const alerts=await page.locator('main [role="alert"]').allTextContents();
    if(errors.length||alerts.some(t=>/could not be completed|does not include access|access required/i.test(t)))
      failures.push({role:runtime.accountRoleCodes[actor.username]??key,path:path.replace(site.id,':site'),errors:[...errors],alerts:alerts.length});
   }
   results.push({role:runtime.accountRoleCodes[actor.username]??key,pages:paths.length});
  } catch(e){failures.push({role:runtime.accountRoleCodes[actor.username]??key,error:e.message.split('\n')[0]});}
  finally{await context.close();}
 }
 console.log(JSON.stringify({accounts:results.length,pages:results.reduce((n,r)=>n+r.pages,0),failures},null,2));
 if(failures.length)process.exitCode=1;
} finally {await browser?.close();await vite?.close();await runtime?.close();}

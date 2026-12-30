// Opt-in G5 browser proof against an isolated disposable PostgreSQL database.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {startEvidenceBrowserRuntime} from '../apps/api/test/support/evidence-browser-runtime.ts';

if(!process.argv.includes('--run')) { console.log('Use --run with disposable loopback PostgreSQL.'); process.exit(0); }
let runtime,vite,browser;
try {
  runtime=await startEvidenceBrowserRuntime({includeAllRoles:true,migrationDatabaseUrl:process.env.MIGRATION_DATABASE_URL,
    runtimeDatabaseUrl:process.env.DATABASE_URL,webOrigin:'http://127.0.0.1:1'});
  const orders=await runtime.seedG5ForTest();
  vite=await createServer({root:resolve('apps/web'),configFile:resolve('apps/web/vite.config.ts'),
    server:{host:'127.0.0.1',port:0,proxy:{'/api':{target:runtime.apiOrigin,changeOrigin:false}}}});
  await vite.listen();
  const origin=new URL(vite.resolvedUrls.local[0]).origin;
  runtime.setWebOrigin(origin);
  browser=await chromium.launch({headless:true,...(process.env.VMMS_BROWSER_CHANNEL==='chromium'?{}:{channel:'chrome'})});
  async function signIn(actor) {
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await context.request.get(origin+'/api/v1/session');
    const csrf=(await context.cookies()).find(c=>c.name==='vmms_csrf');
    assert(csrf);
    const login=await context.request.post(origin+'/api/v1/session',{headers:{Origin:origin,'X-CSRFToken':decodeURIComponent(csrf.value)},
      data:{username:actor.username,password:actor.password}});
    assert.equal(login.status(),200);
    return context;
  }
  const head=await signIn(runtime.actors.creator);
  const page=await head.newPage();
  const visit=order=>origin+'/sites/'+runtime.siteId+'/work-orders/'+order;
  await page.goto(visit(orders.unsettled));
  await page.getByText('Verified allocations do not settle the net issued invoice.').waitFor();
  assert.equal(await page.getByRole('button',{name:'Record commercial handover'}).count(),0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
  await page.goto(visit(orders.settled));
  await page.getByRole('button',{name:'Record commercial handover'}).click();
  await page.getByLabel('Issued invoice').selectOption({index:1});
  await page.getByLabel('Recipient name').fill('Synthetic recipient');
  await page.getByLabel('Custody and identity reference').fill('Synthetic custody');
  await page.getByLabel('Decision reason').fill('Synthetic browser handover');
  await page.getByRole('button',{name:'Record decision'}).click();
  await page.getByText('Commercial handover is already recorded.').waitFor();
  const advisor=await signIn(runtime.actors.advisor);
  const other=await advisor.newPage();
  await other.goto(visit(orders.unsettled));
  await other.getByRole('heading',{name:/SYN-FIN-/}).waitFor();
  assert.equal(await other.getByText('Verified allocations do not settle the net issued invoice.').count(),0);
  assert.equal(await other.getByRole('button',{name:'Record commercial handover'}).count(),0);
  console.log('PASS G5 browser: unpaid blocker, settled handover, duplicate prevention, mobile width and restricted advisor view');
} finally {
  await browser?.close(); await vite?.close(); await runtime?.close();
}

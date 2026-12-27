import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import AxeBuilder from '@axe-core/playwright';

const site='10000000-0000-4000-8000-000000000002';
const operator='10000000-0000-4000-8000-000000000013';
const target='10000000-0000-4000-8000-000000000014';
const server=await createServer({root:'apps/web',server:{host:'127.0.0.1',port:0},logLevel:'error'});
await server.listen();
const address=server.httpServer.address();
const origin='http://127.0.0.1:'+address.port;
const browser=await chromium.launch({headless:true});
let checks=0;
try {
  for(const viewport of [{width:390,height:844},{width:1440,height:900}]) {
    const context=await browser.newContext({viewport,serviceWorkers:'block'});
    let item={id:target,displayName:'Synthetic Staff',active:true,canWrite:true,revision:1,protected:false};
    let posts=0,activations=0;
    let enrollment={id:'10000000-0000-4000-8000-000000000015',displayName:'Synthetic Enrollee',email:'enrollee@example.test',
      siteAccess:'write-enabled',requestedRole:null,remoteState:'enrolled',state:'invitation-issued',revision:3,createdAt:'2026-12-27T10:00:00Z'};
    await context.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(url.origin!==origin)return route.abort();
      if(!url.pathname.startsWith('/api/'))return route.continue();
      const json=(body,status=200,headers={})=>route.fulfill({status,contentType:'application/json',headers,body:JSON.stringify(body)});
      if(url.pathname==='/api/v1/owner/session')return json({authenticated:false});
      if(url.pathname==='/api/v1/session')return json({authenticated:true,user:{id:operator,displayName:'Synthetic Operator'},
        sites:[{id:site,name:'Synthetic Centre',code:'SYN',timeZone:'Africa/Accra',canWrite:true,roleCodes:['vmms-operator']}]},200,{'set-cookie':'vmms_csrf=synthetic; Path=/; SameSite=Strict'});
      if(url.pathname.endsWith('/staff/account-provisioning-requests'))return json({requests:[enrollment],page:1,pageSize:25,totalCount:1,totalPages:1});
      if(url.pathname.endsWith('/staff/account-provisioning-requests/'+enrollment.id+'/activate')&&req.method()==='POST') {
        assert.equal(req.postDataJSON().expectedVersion,3);assert.ok(req.headers()['idempotency-key']);
        activations++;enrollment={...enrollment,state:'active',revision:4};
        return json({id:enrollment.id,staffUserId:target,revision:4});
      }
      if(url.pathname.endsWith('/staff/account-audit'))return json({items:[],page:1,hasMore:false});
      if(url.pathname.endsWith('/staff/site-access'))return json({items:[item],page:1,hasMore:false});
      if(url.pathname.endsWith('/staff/site-access/'+target)&&req.method()==='POST'){
        const body=req.postDataJSON();assert.equal(body.expectedVersion,1);assert.equal(body.active,false);
        assert.ok(req.headers()['idempotency-key']);posts++;item={...item,active:false,revision:2};return json(item);
      }
      console.error('Unexpected synthetic request:',req.method(),url.pathname);
      return json({error:{code:'UNEXPECTED',message:'Unexpected synthetic request'}},404);
    });
    const page=await context.newPage();
    await page.goto(origin+'/sites/'+site+'/staff/accounts');
    try { await page.getByRole('heading',{name:'Staff site access'}).waitFor({timeout:10000}); }
    catch(error){console.error('Synthetic page:',(await page.locator('body').innerText()).slice(0,800));throw error;}
    await page.getByRole('button',{name:'Review access'}).click();
    await page.getByLabel('Account access').selectOption('suspended');
    await page.getByLabel('Reason',{exact:true}).fill('Synthetic offboarding');
    await page.getByRole('button',{name:'Save access'}).click();
    await page.getByText('Suspended',{exact:true}).waitFor();
    assert.equal(posts,1);
    await page.getByText('Review and activate site access').click();
    await page.getByLabel('Approval reason').fill('Synthetic verified enrollment');
    await page.getByRole('button',{name:'Activate access'}).click();
    await page.getByText('Account active',{exact:true}).waitFor();
    assert.equal(activations,1);
    const results=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
    if(results.violations.length)console.error(JSON.stringify(results.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>({target:n.target,summary:n.failureSummary}))}))));
    assert.equal(results.violations.length,0,JSON.stringify(results.violations.map(v=>v.id)));
    checks++;
    await context.close();
  }
  console.log(JSON.stringify({syntheticBrowserProfiles:checks,siteSuspension:true,verifiedEnrollmentActivation:true,accessibilityViolations:0}));
} finally {await browser.close();await server.close();}

import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright';

const site='10000000-0000-4000-8000-000000000002';
const operator='10000000-0000-4000-8000-000000000013';
const target='10000000-0000-4000-8000-000000000014';
const profile='10000000-0000-4000-8000-000000000015';
const server=await createServer({root:'apps/web',server:{host:'127.0.0.1',port:0},logLevel:'error'});
await server.listen();
const origin='http://127.0.0.1:'+server.httpServer.address().port;
const browser=await chromium.launch({headless:true,...(process.env.VMMS_BROWSER_CHANNEL==='chromium'?{}:{channel:'chrome'})});
try {
  for(const viewport of [{width:390,height:844},{width:1440,height:900}]){
    const context=await browser.newContext({viewport,serviceWorkers:'block'});
    let suspended=false,posts=0;
    await context.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(url.origin!==origin)return route.abort();
      if(!url.pathname.startsWith('/api/'))return route.continue();
      const json=(body,status=200,headers={})=>route.fulfill({status,contentType:'application/json',headers,body:JSON.stringify(body)});
      if(url.pathname==='/api/v1/owner/session')return json({authenticated:false});
      if(url.pathname==='/api/v1/session')return json({authenticated:true,user:{id:operator,displayName:'Synthetic Operator'},
        sites:[{id:site,name:'Synthetic Centre',code:'SYN',timeZone:'Africa/Accra',canWrite:true,roleCodes:['vmms-operator','head-service-centre']}]},
        200,{'set-cookie':'vmms_csrf=synthetic; Path=/; SameSite=Strict'});
      if(url.pathname.endsWith('/staff/account-provisioning-requests'))return json({requests:[],page:1,pageSize:25,totalCount:0,totalPages:0});
      if(url.pathname.endsWith('/staff/account-audit'))return json({items:suspended?[{
        id:profile,eventType:'staff-account.site-access-changed',createdAt:'2026-12-31T12:00:00Z',actorName:'Synthetic Operator',version:1
      }]:[],page:1,hasMore:false});
      if(url.pathname.endsWith('/workforce/activity'))return json({items:[{
        id:profile,eventType:'staff-account.site-access-changed',createdAt:'2026-12-31T12:00:00Z',
        actorName:'Synthetic Operator',aggregateType:'staff-site-access',aggregateVersion:1,workOrderReference:null
      }],nextCursor:null,pageSize:25});
      if(url.pathname.endsWith('/staff/site-access'))return json({items:[],page:1,hasMore:false});
      if(url.pathname.endsWith('/staff/offboarding'))return json({items:suspended?[]:[{
        profileId:profile,staffUserId:target,displayName:'Synthetic Employee',revision:1,canWrite:true
      }],page:1,hasMore:false});
      if(url.pathname.endsWith('/staff/site-access/'+target)&&req.method()==='POST'){
        const body=req.postDataJSON();
        assert.deepEqual(body,{expectedVersion:1,active:false,canWrite:true,offboardingProfileId:profile,reason:'Synthetic approved end'});
        assert.ok(req.headers()['idempotency-key']);assert.equal(req.headers()['x-csrftoken'],'synthetic');
        suspended=true;posts++;
        return json({id:target,displayName:'Synthetic Employee',active:false,canWrite:true,revision:2,protected:false});
      }
      return json({error:{code:'UNEXPECTED',message:'Unexpected synthetic request'}},404);
    });
    const page=await context.newPage();
    await page.goto(origin+'/sites/'+site+'/staff/accounts');
    await page.getByRole('button',{name:'Review Synthetic Employee'}).click();
    await page.getByLabel('Reason',{exact:true}).fill('Synthetic approved end');
    await page.getByRole('button',{name:'Suspend site access'}).click();
    await page.getByText('There are no eligible ended profiles on this page.').waitFor();
    assert.equal(posts,1);
    await page.getByRole('heading',{name:'Account activity'}).scrollIntoViewIfNeeded();
    await page.getByText('Site access changed',{exact:true}).waitFor();
    await page.goto(origin+'/sites/'+site+'/activity');
    await page.getByRole('heading',{name:'Site activity',exact:true}).waitFor();
    await page.getByText('staff account · site access changed',{exact:true}).waitFor();
    assert.equal(await page.getByText(/offboarding.suspended/i).count(),0);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    await context.close();
  }
  console.log('Offboarding browser UI: desktop and mobile passed with synthetic API responses.');
} finally {await browser.close();await server.close();}

import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright';

const site='10000000-0000-4000-8000-000000000002';
const order='10000000-0000-4000-8000-000000000003';
const invoice='10000000-0000-4000-8000-000000000004';
const plugin={
  name:'synthetic-settlement-proof',
  resolveId(id){if(id==='virtual:settlement-proof')return '\0virtual:settlement-proof';},
  load(id){if(id==='\0virtual:settlement-proof')return `
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
    import {VehicleCloseoutWorkspace} from '/src/vehicle-closeout-workspace.tsx';
    createRoot(document.getElementById('root')).render(React.createElement(QueryClientProvider,
      {client:new QueryClient({defaultOptions:{queries:{retry:false}}})},
      React.createElement(VehicleCloseoutWorkspace,{siteId:'${site}',order:{id:'${order}',evidence:[]},showGuidance:true,refresh:()=>{}})));
  `;},
  configureServer(server){server.middlewares.use('/__settlement-proof',async(req,res)=>{
    res.setHeader('Content-Type','text/html');
    res.end(await server.transformIndexHtml('/__settlement-proof','<!doctype html><html lang="en"><body><div id="root"></div><script type="module" src="/@id/__x00__virtual:settlement-proof"></script></body></html>'));
  });},
};
const server=await createServer({root:'apps/web',plugins:[plugin],server:{host:'127.0.0.1',port:0},logLevel:'error'});
await server.listen();
const origin='http://127.0.0.1:'+server.httpServer.address().port;
const browser=await chromium.launch({headless:true,...(process.env.VMMS_BROWSER_CHANNEL==='chromium'?{}:{channel:'chrome'})});
try{
  for(const viewport of [{width:390,height:844},{width:1440,height:900}]){
    const context=await browser.newContext({viewport});
    let reads=0;
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      if(!url.pathname.startsWith('/api/'))return route.continue();
      assert.equal(url.pathname,`/api/v1/sites/${site}/work-orders/${order}/technical-closeout`);
      reads++;
      return route.fulfill({json:{version:4,taskClass:'repair',policy:null,effectiveG2Available:false,
        canComplete:false,canRelease:false,canInspect:false,canPostInspect:false,releaseId:null,
        canReviewHandover:true,canHandover:false,canReviewSettlement:true,
        handoverBlockers:[{code:'MULTIPLE_INVOICES_REVIEW_REQUIRED',message:'Reconcile all issued invoices before handover.'}],
        invoices:[{id:invoice,number:'SYN-001'}],settlementReview:[{invoiceId:invoice,number:'SYN-001',
          balance:{currency:'GHS',totalMinor:'30000',allocatedMinor:'30000',refundedMinor:'5000',creditedMinor:'5000',
            paidMinor:'25000',dueMinor:'25000',pendingRefund:true,payerMatches:true,settled:false}}]}});
    });
    const page=await context.newPage();
    await page.goto(origin+'/__settlement-proof');
    await page.getByRole('heading',{name:'Invoice settlement review'}).waitFor();
    await page.getByText('A refund is pending.').waitFor();
    await page.getByText('Reconcile all issued invoices before handover.').waitFor();
    assert.equal(await page.getByRole('button',{name:'Record commercial handover'}).count(),0);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    assert.equal(reads,1);
    await context.close();
  }
  console.log('G5 settlement review: desktop/mobile synthetic browser checks passed.');
}finally{await browser.close();await server.close();}

import assert from "node:assert/strict";
import { createServer } from "vite";
import { chromium } from "playwright";
import { workspacePages } from "../apps/web/src/workspace-pages.ts";

const site="10000000-0000-4000-8000-000000000001";
const server=await createServer({root:"apps/web",server:{host:"127.0.0.1",port:0},logLevel:"error"});
await server.listen();
const origin=`http://127.0.0.1:${server.httpServer.address().port}`;
const browser=await chromium.launch({headless:true});
try {
  const context=await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:"block"});
  await context.route("**/*",route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(!url.pathname.startsWith("/api/"))return route.continue();
    const json=(body,status=200)=>route.fulfill({status,contentType:"application/json",body:JSON.stringify(body)});
    if(url.pathname==="/api/v1/owner/session")return json({authenticated:false});
    if(url.pathname==="/api/v1/session")return json({authenticated:true,
      user:{id:"10000000-0000-4000-8000-000000000005",displayName:"Synthetic Staff"},
      sites:[{id:site,name:"Synthetic Centre",code:"SYN",timeZone:"Africa/Accra",canWrite:true,
        roleCodes:["head-service-centre","system-administrator","service-advisor","technician-engineer-trainee"]}]});
    return json({error:{code:"SYNTHETIC_UNAVAILABLE",message:"Synthetic service unavailable. Try again."}},503);
  });
  const page=await context.newPage();
  const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  let routes=0;
  for(const [pattern,label,purpose] of workspacePages){
    const path=pattern.replace(/:[a-zA-Z]+/g,"10000000-0000-4000-8000-000000000009");
    await page.goto(`${origin}/sites/${site}/${path}`);
    const header=page.locator(".workspace-content > header");
    await header.getByText(label,{exact:true}).waitFor({timeout:10000});
    await header.getByText(purpose,{exact:true}).waitFor({timeout:10000});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`Overflow at ${pattern}`);
    assert.deepEqual(errors,[],`Unhandled error at ${pattern}`);
    routes++;
  }
  console.log(JSON.stringify({workspaceRoutes:routes,contextLabels:true,unhandledErrors:0,apiResponses:"synthetic 503"}));
  await context.close();
  for(const audience of ["owner","partner"]){
    const isolated=await browser.newContext({serviceWorkers:"block"});
    await isolated.route("**/*",route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      if(!url.pathname.startsWith("/api/"))return route.continue();
      const json=body=>route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(body)});
      if(url.pathname==="/api/v1/session")return json(audience==="owner"?{authenticated:false}:{authenticated:true,
        user:{id:"10000000-0000-4000-8000-000000000005",displayName:"Synthetic Partner"},
        sites:[{id:site,name:"Synthetic Centre",code:"SYN",timeZone:"Africa/Accra",canWrite:false,roleCodes:["partner-administrator"]}]});
      if(url.pathname==="/api/v1/owner/session")return json(audience==="owner"?{authenticated:true,audience:"owner"}:{authenticated:false});
      if(url.pathname==="/api/v1/owner/vehicles")return json({vehicles:[]});
      return route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:{code:"UNAVAILABLE",message:"Try again."}})});
    });
    const view=await isolated.newPage();
    await view.goto(audience==="owner"?origin+"/?audience=owner":`${origin}/sites/${site}/intake`);
    if(audience==="owner"){
      await view.getByText("No vehicles are currently available to this account.",{exact:false}).waitFor();
      assert.equal(await view.getByRole("navigation",{name:"Primary navigation"}).count(),0);
    }else{
      await view.waitForURL(`**/partner-claims`);
      assert.equal(await view.getByRole("link",{name:"Work orders",exact:true}).count(),0);
      await view.getByRole("link",{name:"Partner claims"}).waitFor();
    }
    await isolated.close();
  }
  console.log(JSON.stringify({ownerEmpty:true,partnerRestricted:true}));
} finally {await browser.close();await server.close();}

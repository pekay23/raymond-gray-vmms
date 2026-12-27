import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";

const temp=await mkdtemp(join(tmpdir(),"vmms-p04-zoom-"));
const extension=join(temp,"extension");
const { mkdir }=await import("node:fs/promises");
await mkdir(extension);
await writeFile(join(extension,"manifest.json"),JSON.stringify({manifest_version:3,name:"Local zoom test",version:"1.0",
  permissions:["tabs"],background:{service_worker:"worker.js"}}));
await writeFile(join(extension,"worker.js"),"chrome.runtime.onInstalled.addListener(() => {});");
const server=await createServer({root:"apps/web",server:{host:"127.0.0.1",port:0},logLevel:"error"});
await server.listen();
const origin=`http://127.0.0.1:${server.httpServer.address().port}`;
let context;
try {
  context=await chromium.launchPersistentContext(join(temp,"profile"),{channel:"chromium",headless:true,
    viewport:{width:1440,height:900},args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`],
    serviceWorkers:"allow"});
  const worker=context.serviceWorkers()[0]??await context.waitForEvent("serviceworker");
  await context.route("**/*",route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(!url.pathname.startsWith("/api/"))return route.continue();
    const json=(body,headers={})=>route.fulfill({status:200,contentType:"application/json",headers,body:JSON.stringify(body)});
    if(url.pathname==="/api/v1/owner/session")return json({authenticated:false});
    if(url.pathname==="/api/v1/session")return json({authenticated:true,user:{id:"10000000-0000-4000-8000-000000000005",displayName:"Synthetic Advisor"},
      sites:[{id:"10000000-0000-4000-8000-000000000001",name:"Synthetic Centre",code:"SYN",timeZone:"Africa/Accra",canWrite:true,roleCodes:["service-advisor"]}]},
      {"set-cookie":"vmms_csrf=synthetic; Path=/; SameSite=Strict"});
    return route.abort();
  });
  const page=await context.newPage();
  await page.goto(origin+"/sites/10000000-0000-4000-8000-000000000001/intake");
  await page.getByRole("heading",{name:"Register a vehicle visit"}).waitFor();
  for(const zoom of [2,4]){
    const actual=await worker.evaluate(async ({origin,zoom})=>{
      const tab=(await chrome.tabs.query({})).find(t=>t.url?.startsWith(origin));
      if(!tab?.id)throw Error("Local test tab not found");
      await chrome.tabs.setZoom(tab.id,zoom);
      return chrome.tabs.getZoom(tab.id);
    },{origin,zoom});
    assert.ok(Math.abs(actual-zoom)<0.01);
    await page.waitForFunction(z=>Math.abs(window.devicePixelRatio-z)<0.1,zoom);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.locator("#client-name").focus();
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(()=>document.activeElement?.id),"client-code");
    const axe=await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa","wcag21a","wcag21aa"]).analyze();
    assert.deepEqual(axe.violations.map(v=>v.id),[]);
  }
  console.log(JSON.stringify({browserZoom:[200,400],keyboard:true,horizontalOverflow:false,accessibilityViolations:0}));
} finally {
  await context?.close();await server.close();await rm(temp,{recursive:true,force:true});
}

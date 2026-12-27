import assert from "node:assert/strict";
import { createServer } from "vite";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";

const id = n => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const site = id(1), requestId = id(2), orderId = id(3), vin = "WVWZZZ1JZXW000001";
const server = await createServer({root:"apps/web",server:{host:"127.0.0.1",port:0},logLevel:"error"});
await server.listen();
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
const browser = await chromium.launch({headless:true});
const order = {
  id:orderId,reference:"EV-SYN-00001",version:1,createdAt:"2026-12-27T10:00:00Z",
  clientName:"Synthetic showroom",vehicleLabel:"Synthetic EV",vin,registration:"SYN-001",
  status:"intakeDraft",complaintCount:1,openHoldCount:0,
  serviceKind:"repair-maintenance",serviceSource:"unknown",shippingReference:null,
  client:null,owner:null,visitContact:null,clientCode:null,clientBookingSequence:null,
  powertrainClass:"EV",warrantyStatusAtBooking:"unknown",canReviewOperations:false,canResolveHolds:false,
  operationsReview:null,teamLeadAssignment:null,supervisorHandoff:null,workPlan:null,canPrepareWorkPlan:false,
  workPlanBlockReason:"authority-required",
  workflowContext:{stage:"operations-review",responsibility:{role:"operations",name:null,source:"operations-queue"},
    nextAction:"review-job",actionReadiness:"blocked",blockReason:"operations-review-authority-required",dueAt:null,evidenceChecklist:"awaiting-approved-sop"},
  closeoutPath:Array.from({length:7},(_,i)=>({code:["operations-review","lead-handoff","technician-work","supervisor-completion","team-lead-release","head-inspection","client-update"][i],label:"Synthetic step",responsibleRole:"Staff",state:"waiting",detail:"Pending"})),
  completionReadiness:{currentWorkPlan:false,currentSupervisorHandoff:false,openHoldCount:0,tasks:[],blockers:[],state:"blocked"},
  vehicle:{id:id(4),vin,registration:"SYN-001",make:"Synthetic",model:"EV",variant:null,powertrain:null},
  vehicleHistory:[],odometerKm:100,socPercent:null,sohPercent:null,complaints:[],tasks:[],holds:[],evidence:[],
  diagnosticFindings:[],intakeFacts:[],history:[],gates:[]
};
let profiles=0, submissions=0, returningVisits=0, conflicts=0;
try {
  for (const viewport of [{width:390,height:844},{width:768,height:1024},{width:1440,height:900},{width:720,height:450},{width:360,height:225}]) {
    const context=await browser.newContext({viewport,serviceWorkers:"block"});
    let requestVersion=1;
    await context.route("**/*",async route=>{
      const req=route.request(), url=new URL(req.url());
      if(url.origin!==origin)return route.abort();
      if(!url.pathname.startsWith("/api/"))return route.continue();
      const json=(body,status=200,headers={})=>route.fulfill({status,contentType:"application/json",headers,body:JSON.stringify(body)});
      if(url.pathname==="/api/v1/owner/session")return json({authenticated:false});
      if(url.pathname==="/api/v1/session")return json({authenticated:true,user:{id:id(5),displayName:"Synthetic Advisor"},
        sites:[{id:site,name:"Synthetic Centre",code:"SYN",timeZone:"Africa/Accra",canWrite:true,roleCodes:["service-advisor"]}]},200,{"set-cookie":"vmms_csrf=synthetic; Path=/; SameSite=Strict"});
      if(url.pathname.endsWith("/service-requests/"+requestId))return json({id:requestId,version:requestVersion,status:"open",requestKind:"repair-maintenance",vehicleSource:"unknown",shippingReference:null,sourceChannel:"Phone",
        concern:"Charging concern",reportedContactName:"Caller",reportedContactPhone:null,reportedContactRelationship:"driver",
        reportedVehicle:null,reportedClient:null,nextAction:null,callbackDueAt:null,workOrderId:null});
      if(url.pathname.endsWith("/clients/lookup"))return json([{id:id(7),clientCode:"SYN-CLIENT",kind:"organisation",name:"Synthetic showroom"}]);
      if(url.pathname.endsWith("/vehicles/lookup"))return json(order.vehicle);
      if(url.pathname.endsWith("/vehicles/search"))return json(url.searchParams.get("vin")===vin?[order.vehicle]:[
        {...order.vehicle}, {...order.vehicle,id:id(6),vin:"WVWZZZ1JZXW100001"}]);
      if(url.pathname.endsWith("/work-orders"))return json({items:[],pagination:{page:1,pageSize:25,totalItems:0,totalPages:0},
        totals:{open:0,held:0,intakeDrafts:0},asOf:"2026-12-27T10:00:00Z"});
      if(url.pathname.endsWith("/service-history")){
        const value=url.searchParams.get("vin");
        return json({matchState:value==="00000"?"ambiguous":value===vin?"found":"not-found",
          vehicle:value===vin?order.vehicle:null,items:[],pagination:{page:1,pageSize:10,totalItems:0,totalPages:0}});
      }
      if(req.method()==="POST" && (url.pathname.endsWith("/intake-drafts")||url.pathname.endsWith("/reception"))){
        const body=req.postDataJSON(), intake=body.intake??body;
        if(url.pathname.endsWith("/intake-drafts")){
          assert.equal(intake.client.partyId,id(7));assert.equal(intake.vehicle.vehicleId,id(4));returningVisits++;return json(order);
        }
        assert.equal(intake.client.name,"Synthetic showroom");
        assert.equal(intake.owner.name,"Synthetic owner");
        assert.equal(intake.visitContact.name,"Synthetic driver");
        assert.equal(intake.vehicle.vin,vin);
        assert.equal(intake.complaint,"Charging concern");
        assert.ok(req.headers()["idempotency-key"]);
        if(viewport.width===1440 && requestVersion===1){
          requestVersion=2;conflicts++;
          return json({error:{code:"STALE_VERSION",message:"This request changed. Review its latest details."}},409);
        }
        assert.equal(body.expectedVersion,requestVersion);
        submissions++;return json(order);
      }
      if(url.pathname.endsWith("/work-orders/"+orderId))return json(order);
      return json({error:{code:"UNEXPECTED",message:"Unexpected synthetic request"}},404);
    });
    const page=await context.newPage();
    await page.goto(`${origin}/sites/${site}/intake`);
    await page.getByRole("heading",{name:"Register a vehicle visit"}).waitFor();
    if(viewport.width>=900){
      await page.getByRole("button",{name:"Collapse sidebar"}).click();
      assert.equal(await page.getByRole("button",{name:"Expand sidebar"}).getAttribute("aria-expanded"),"false");
      assert.equal(await page.getByAltText("Raymond Gray").isVisible(),true);
      await page.locator('summary[aria-label="More sections"]').click();
      assert.equal(await page.locator("#workspace-shell").getAttribute("data-navigation-collapsed"),"false");
      await page.getByRole("button",{name:"Collapse sidebar"}).click();
      await page.getByRole("button",{name:"Expand sidebar"}).focus();
      await page.keyboard.press("Enter");
    }
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,"No horizontal page overflow");
    const axe=await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa","wcag21a","wcag21aa"]).analyze();
    if(axe.violations.length) console.error(JSON.stringify(axe.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>({target:n.target,html:n.html,summary:n.failureSummary}))}))));
    assert.deepEqual(axe.violations.map(v=>v.id),[]);
    await page.locator("#vin-search").fill("00001");
    await page.getByRole("button",{name:"Search vehicles"}).click();
    await page.getByText("More than one vehicle matches.",{exact:false}).waitFor();
    await page.goto(`${origin}/sites/${site}/service-history`);
    await page.locator("#service-history-vin").fill("IOQ00");
    await page.getByRole("button",{name:"Find history"}).click();
    await page.getByRole("alert").getByText("Enter the full 17-character VIN or its last 5 characters.").waitFor();
    await page.locator("#service-history-vin").fill("11111");
    await page.getByRole("button",{name:"Find history"}).click();
    await page.getByText("No unique vehicle match").waitFor();
    await page.locator("#service-history-vin").fill("00000");
    await page.getByRole("button",{name:"Find history"}).click();
    await page.getByRole("heading",{name:"More than one vehicle matches"}).waitFor();
    await page.getByRole("button",{name:"Enter full VIN"}).click();
    assert.equal(await page.locator("#service-history-vin").evaluate(el=>el===document.activeElement),true);
    await page.locator("#service-history-vin").fill(vin);
    await page.getByRole("button",{name:"Find history"}).click();
    await page.getByText("VIN found",{exact:true}).waitFor();
    await page.goto(`${origin}/sites/${site}/requests/${requestId}/reception`);
    await page.getByRole("heading",{name:"Confirm vehicle arrival and create job"}).waitFor();
    for(const [field,value] of Object.entries({"client-name":"Synthetic showroom","owner-name":"Synthetic owner",
      "contact-name":"Synthetic driver","contact-phone":"+233200000001","vehicle-vin":vin,
      "vehicle-registration":"SYN-001","vehicle-make":"Synthetic","vehicle-model":"EV",odometer:"100"}))
      await page.locator("#"+field).fill(value);
    await page.locator("#booking-powertrain-class").selectOption("EV");
    await page.getByRole("button",{name:"Save in this tab"}).click();
    await page.reload();
    assert.equal(await page.locator("#client-name").inputValue(),"Synthetic showroom");
    assert.equal(await page.locator("#customer-concern").inputValue(),"Charging concern");
    await page.getByRole("checkbox",{name:"I confirmed the paying client, vehicle and visit match this request"}).check();
    await page.getByRole("button",{name:"Register visit for Operations review"}).click();
    if(viewport.width===1440){
      await page.getByRole("button",{name:"Use reviewed request version"}).waitFor();
      await page.getByRole("button",{name:"Use reviewed request version"}).click();
      await page.getByRole("checkbox",{name:"I confirmed the paying client, vehicle and visit match this request"}).check();
      await page.getByRole("button",{name:"Register visit for Operations review"}).click();
    }
    await page.waitForURL(`**/work-orders/${orderId}`);
    if(viewport.width===1440){
      await page.goto(`${origin}/sites/${site}/intake`);
      await page.locator("#client-search").fill("Synthetic");
      await page.getByRole("button",{name:"Search paying clients"}).click();
      await page.getByRole("button",{name:/Synthetic showroom/}).click();
      await page.locator("#vehicle-vin").fill(vin);
      await page.getByRole("button",{name:"Find vehicle at this site"}).click();
      await page.getByRole("button",{name:"Use this vehicle"}).click();
      await page.locator("#owner-name").fill("Synthetic owner");
      await page.locator("#contact-name").fill("Synthetic driver");
      await page.locator("#contact-phone").fill("+233200000001");
      await page.locator("#odometer").fill("101");
      await page.locator("#booking-powertrain-class").selectOption("EV");
      await page.locator("#customer-concern").fill("Charging concern");
      await context.setOffline(true);
      await page.getByText("Connection lost.",{exact:false}).waitFor();
      assert.equal(await page.getByRole("button",{name:"Register visit for Operations review"}).isDisabled(),true);
      await context.setOffline(false);
      await page.getByRole("button",{name:"Register visit for Operations review"}).click();
      await page.waitForURL(`**/work-orders/${orderId}`);
      await page.goto(`${origin}/sites/${site}/work-orders`);
      await page.locator("#work-order-vin").fill("00001");
      await page.getByRole("button",{name:"Find vehicle work orders"}).click();
      await page.getByText("More than one vehicle matches. Enter the full 17-character VIN.",{exact:false}).waitFor();
      await page.locator("#work-order-vin").fill(vin);
      await page.getByRole("button",{name:"Find vehicle work orders"}).click();
      await page.getByText("Showing work orders for the matched vehicle.").waitFor();
    }
    profiles++;
    await context.close();
  }
  console.log(JSON.stringify({profiles,submissions,returningVisits,conflicts,accessibilityViolations:0,synthetic:true,
    viewportNote:"720px and 360px approximate 200% and 400% reflow from 1440px"}));
} finally {await browser.close();await server.close();}

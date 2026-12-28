import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
const origin=new URL(process.env.VMMS_LOCAL_ORIGIN??'');
assert.equal(origin.hostname,'127.0.0.1');assert.equal(origin.protocol,'http:');
const accounts=JSON.parse(await readFile(process.env.VMMS_LOCAL_ACCOUNTS,'utf8'));
const browser=await chromium.launch({headless:true,channel:'chrome'});
try {
 const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
 await context.route('**/*',r=>new URL(r.request().url()).origin===origin.origin?r.continue():r.abort());
 const page=await context.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin.origin+'/?audience=staff');
 await page.getByRole('button',{name:'Continue to secure sign-in'}).click();
 await page.getByLabel('Staff account').selectOption(accounts.advisor.username);
 await page.getByLabel('Password').fill(accounts.advisor.password);
 await page.getByRole('button',{name:'Sign in locally'}).click();
 await page.getByLabel('Current roles').getByText('Service Advisor').waitFor();
 await page.getByRole('link',{name:'Open work orders'}).click();
 const links=page.getByRole('region',{name:'All work orders at this service centre'}).getByRole('link');
 await links.first().waitFor();
 let target;
 for(const link of await links.all()){
  const href=await link.getAttribute('href'),path=href?.match(/\/sites\/([^/]+)\/work-orders\/([^/]+)$/);
  if(!path)continue;
  const response=await context.request.get(origin.origin+'/api/v1/sites/'+path[1]+'/work-orders/'+path[2]);
  if(response.ok()){
   const order=await response.json();
   if(order.vehicleHistory.some(v=>v.id!==order.id&&!v.handoverRecorded)){target=href;break;}
  }
 }
 assert(target,'Seed a repeat visit with --seed-repeat-visit');
 await page.goto(origin.origin+target);
 await page.getByRole('heading',{name:'Customer concerns'}).waitFor();
 await page.getByRole('heading',{name:'Proposed work scope'}).waitFor();
 const path=new URL(page.url()).pathname.match(/\/sites\/([^/]+)\/work-orders\/([^/]+)/);assert(path);
 const res=await context.request.get(origin.origin+'/api/v1/sites/'+path[1]+'/work-orders/'+path[2]);
 assert.equal(res.status(),200);
 const order=await res.json();assert(order.vehicleHistory.length);
 assert(order.vehicleHistory.every(v=>typeof v.handoverRecorded==='boolean'));
 const other=order.vehicleHistory.filter(v=>v.id!==order.id&&!v.handoverRecorded);
 assert(other.length);await page.getByRole('heading',{name:'Other visits without recorded handover'}).waitFor();
 for(const width of [320,390,768,1440]){
  await page.setViewportSize({width,height:900});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const overflow=await page.evaluate(()=>({width:document.documentElement.scrollWidth,items:[...document.querySelectorAll('body *')].filter(el=>el.getBoundingClientRect().right>innerWidth+1).slice(0,8).map(el=>[el.tagName,el.className,el.getBoundingClientRect().right])}));
  assert(overflow.width<=width,'Horizontal overflow at '+width+': '+JSON.stringify(overflow));
 }
 assert.deepEqual(errors,[]);
 console.log('Advisor work-order view, history response and responsive layout passed. Related visits: '+other.length);
} finally {await browser.close();}

import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';
const origin=new URL(process.env.VMMS_LOCAL_ORIGIN??'');
assert.equal(origin.hostname,'127.0.0.1');assert.equal(origin.protocol,'http:');assert(origin.port);
const accounts=JSON.parse(await readFile(process.env.VMMS_LOCAL_ACCOUNTS,'utf8'));
const roles=[
  ['creator','Head of Service Centre',true,true],
  ['teamLead','EV Team Lead',false,false],
  ['supervisor','Supervisor',false,false],
  ['technician','Technician / Engineer / Trainee',false,false],
  ['advisor','Service Advisor',true,true],
  ['qualityInspector','Quality Inspector',false,false],
  ['partsInventory','Parts & Inventory',false,false],
];
const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
const results=[];
try {
  for(const [key,label,requests,intake] of roles){
    assert(accounts[key],key+' account missing');
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin.origin?route.continue():route.abort());
    const page=await context.newPage(),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(origin.origin+'/?audience=staff');
    await page.getByRole('button',{name:'Continue to secure sign-in'}).click();
    await page.getByLabel('Staff account').selectOption(accounts[key].username);
    await page.getByLabel('Password').fill(accounts[key].password);
    await page.getByRole('button',{name:'Sign in locally'}).click();
    await page.getByLabel('Current roles').getByText(label,{exact:true}).waitFor();
    await page.getByRole('heading',{name:'Today',exact:true}).waitFor();
    assert.equal(await page.getByRole('link',{name:'Start intake'}).count()>0,intake,key+' intake');
    assert.equal(await page.getByRole('link',{name:'Open requests'}).count()>0,requests,key+' requests');
    await page.getByRole('link',{name:'Open work orders'}).click();
    await page.getByRole('heading',{name:'Work orders',exact:true}).waitFor();
    assert.deepEqual(errors,[],key);
    results.push({role:label,requests,intake,workOrders:'PASS'});
    await context.close();
  }
  await writeFile('docs/verification/service-advisor-workspace/role-navigation-results.json',
    JSON.stringify({recordedAt:new Date().toISOString(),result:'PASS',results,
      limitations:['Synthetic workshop roles only. No write authority or production acceptance tested.']},null,2)+'\n');
  console.log('Workshop role navigation passed for '+results.length+' synthetic accounts.');
} finally {await browser.close();}

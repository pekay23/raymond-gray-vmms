import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {request,chromium} from 'playwright';
const origin=new URL(process.env.VMMS_LOCAL_ORIGIN??'');
assert.equal(origin.hostname,'127.0.0.1');assert.equal(origin.protocol,'http:');assert(origin.port);
const accounts=JSON.parse(await readFile(process.env.VMMS_LOCAL_ACCOUNTS,'utf8'));
const entries=Object.entries(accounts),results=[];
const browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
try {
  const page=await browser.newPage();
  await page.goto(origin.origin+'/__local-sign-in');
  const options=await page.getByLabel('Staff account').locator('option').evaluateAll(elements=>elements.map(e=>({value:e.value,label:e.textContent})));
  assert.equal(options.length,entries.length);
  for(const [,account] of entries) {
    assert(options.some(option=>option.value===account.username&&option.label===account.label));
  }
} finally {await browser.close();}
let creatorSite,otherSite,peerUser,teamLeadUser;
for(const [key,account] of entries) {
  assert(account.roleCode&&account.label);
  const client=await request.newContext({baseURL:origin.origin});
  try {
    const initial=await client.get('/api/v1/session');assert.equal(initial.status(),200);
    const csrf=(await client.storageState()).cookies.find(c=>c.name==='vmms_csrf');assert(csrf);
    const login=await client.post('/api/v1/session',{headers:{Origin:origin.origin,'X-CSRFToken':decodeURIComponent(csrf.value)},
      data:{username:account.username,password:account.password}});
    assert.equal(login.status(),200,key+' login');
    const session=await (await client.get('/api/v1/session')).json();
    assert(session.authenticated,key+' session');
    const matching=session.sites.filter(site=>site.roleCodes.includes(account.roleCode));
    assert.equal(matching.length,1,key+' role placement');
    assert.deepEqual(matching[0].roleCodes,[account.roleCode],key+' unexpected roles');
    if(key==='creator') creatorSite=matching[0].id;
    if(key==='otherTenant') otherSite=matching[0].id;
    if(key==='peer') peerUser=session.user.id;
    if(key==='teamLead') teamLeadUser=session.user.id;
    if(key==='otherTenant'||key==='creator') {
      const target=key==='otherTenant'?creatorSite:otherSite;
      if(target) {
        const denied=await client.get('/api/v1/sites/'+target+'/work-orders');
        assert([403,404].includes(denied.status()),key+' cross-tenant access');
      }
    }
    results.push({account:key,role:account.roleCode,result:'PASS'});
  } finally {await client.dispose();}
}
assert(creatorSite&&otherSite&&creatorSite!==otherSite);
assert(peerUser&&teamLeadUser&&peerUser!==teamLeadUser);
// Check the reverse tenant boundary after both site IDs are known.
const creator=accounts.creator;
const client=await request.newContext({baseURL:origin.origin});
try {
  await client.get('/api/v1/session');
  const csrf=(await client.storageState()).cookies.find(c=>c.name==='vmms_csrf');assert(csrf);
  assert.equal((await client.post('/api/v1/session',{headers:{Origin:origin.origin,'X-CSRFToken':decodeURIComponent(csrf.value)},
    data:{username:creator.username,password:creator.password}})).status(),200);
  assert([403,404].includes((await client.get('/api/v1/sites/'+otherSite+'/work-orders')).status()));
} finally {await client.dispose();}
const scenarioBrowser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
try {
  for(const [key,label,siteName] of [
    ['creator','Head of Service Centre','Synthetic Browser Site'],
    ['peer','EV Team Lead','Synthetic Browser Site'],
    ['otherTenant','Head of Service Centre','Synthetic Other Site'],
  ]) {
    const context=await scenarioBrowser.newContext({viewport:{width:390,height:844}});
    const page=await context.newPage();
    await page.goto(origin.origin+'/?audience=staff');
    await page.getByRole('button',{name:'Continue to secure sign-in'}).click();
    await page.getByLabel('Staff account').selectOption(accounts[key].username);
    await page.getByLabel('Password').fill(accounts[key].password);
    await page.getByRole('button',{name:'Sign in locally'}).click();
    await page.getByLabel('Current roles').getByText(label,{exact:true}).waitFor();
    await page.getByText(siteName,{exact:true}).first().waitFor();
    await page.getByRole('heading',{name:'Today',exact:true}).waitFor();
    await context.close();
  }
} finally {await scenarioBrowser.close();}
const dir='docs/verification/role-account-coverage';
await mkdir(dir,{recursive:true});
await writeFile(dir+'/results.json',JSON.stringify({recordedAt:new Date().toISOString(),result:'PASS',
  accounts:results.length,distinctRoles:new Set(results.map(r=>r.role)).size,
  selectorMatches:true,separateTenantDeniedBothDirections:true,peerIsDistinct:true,scenarioBrowserSignIns:true,results,
  limitations:['Synthetic role placements only. No technical, financial or partner authority is implied.']},null,2)+'\n');
console.log('Verified '+results.length+' synthetic accounts, '+new Set(results.map(r=>r.role)).size+' distinct roles, and tenant isolation.');

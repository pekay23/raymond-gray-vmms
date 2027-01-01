// Read-only browser review. No credentials, submissions, or production writes.
import {createRequire} from 'node:module';
const require=createRequire(new URL('../apps/web/package.json',import.meta.url));
const {chromium}=require('playwright');
const allowed=new Set(['vmms.raymond-gray.org','vehicleservices.raymond-gray.org','www.raymond-gray.org',
 'raymond-gray.org','auth.raymond-gray.org']);
const checks=[
 {name:'VMMS sign-in',url:'https://vmms.raymond-gray.org/?audience=staff',
  text:/Sign in to VMMS|You’re signed out|staff workspace/i,handoff:true},
 {name:'Vehicle Services catchment',url:'https://vehicleservices.raymond-gray.org/book/catchment',
  text:/Local vehicle assistance/i,paused:true},
 {name:'Vehicle Services private tracking',url:'https://vehicleservices.raymond-gray.org/book/catchment/track',
  text:/Private request tracking/i},
 {name:'Platform vehicle redirect',url:'https://www.raymond-gray.org/services/vehicle-repairs',
  finalHost:'vehicleservices.raymond-gray.org',text:/Raymond Gray|vehicle/i},
 {name:'Auth discovery',url:'https://auth.raymond-gray.org/api/auth/.well-known/openid-configuration',
  json:true}
];
const browser=await chromium.launch({headless:true,executablePath:process.env.VMMS_BROWSER_EXECUTABLE||undefined});
let failures=0;
try{
 for(const width of [390,1280]){
  const context=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
  await context.route('**/*',async route=>{
   const r=route.request(),u=new URL(r.url());
   if(!['GET','HEAD'].includes(r.method())||!allowed.has(u.hostname))return route.abort();
   return route.continue();
  });
  for(const check of checks){
   const page=await context.newPage();
   try{
    const response=await page.goto(check.url,{waitUntil:'domcontentloaded',timeout:45000});
    if(!response?.ok())throw Error('HTTP '+(response?.status()??'unavailable'));
    if(check.finalHost&&new URL(page.url()).hostname!==check.finalHost)throw Error('unexpected redirect');
    if(check.json){
     const data=await response.json();
     if(data.issuer!=='https://auth.raymond-gray.org/api/auth'||!data.authorization_endpoint)throw Error('invalid discovery');
    }else{
     await page.waitForFunction(pattern=>new RegExp(pattern,'i').test(document.body.innerText),check.text.source,{timeout:15000});
     const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);
     if(overflow)throw Error('horizontal overflow');
     if(check.paused&&!await page.getByText(/Online requests are paused/i).isVisible())throw Error('submission pause not shown');
     if(check.handoff){
      await page.getByRole('button',{name:'Continue to secure sign-in'}).click({timeout:15000});
      await page.waitForURL(u=>u.hostname==='auth.raymond-gray.org',{timeout:20000});
     }
    }
    console.log('PASS',width,check.name);
   }catch(e){
    failures++;console.log('FAIL',width,check.name,String(e.message).split('\n')[0].slice(0,120));
   }finally{await page.close();}
  }
  await context.close();
 }
}finally{await browser.close();}
if(failures)process.exitCode=1;

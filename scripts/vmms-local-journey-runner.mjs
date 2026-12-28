// Disposable local browser verification. Never accepts a database URL.
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const exec = promisify(execFile);
const token = () => randomBytes(16).toString('hex');
const name = 'vmms-journey-' + token();
const password = token();
const docker = async (...args) => (await exec('docker', args)).stdout.trim();
let created = false;
let interactiveRuntime, vite, privateDirectory, deviceServer, localClamAv, scannerController, scannerLoop;
try {
  await docker('run','-d','--rm','--name',name,'-p','127.0.0.1::5432','-e','POSTGRES_USER=fixture_owner','-e','POSTGRES_PASSWORD='+password,'postgres:17');
  created = true;
  const port = (await docker('port',name,'5432/tcp')).split(':').at(-1);
  for (let attempt=0; ; attempt++) {
    try { await docker('exec',name,'pg_isready','-h','127.0.0.1','-U','fixture_owner'); break; }
    catch { if (attempt >= 90) throw Error('PostgreSQL startup timed out'); await delay(1000); }
  }
  const runtimePassword = token();
  await docker('exec',name,'psql','-U','fixture_owner','-d','postgres','-v','ON_ERROR_STOP=1','-c',
    `CREATE ROLE vmms_runtime LOGIN PASSWORD '${runtimePassword}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`);
  await docker('exec',name,'psql','-U','fixture_owner','-d','postgres','-v','ON_ERROR_STOP=1','-c',
    'CREATE ROLE vmms_evidence_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS');
  const env = { PATH:process.env.PATH, HOME:process.env.HOME, TMPDIR:process.env.TMPDIR,
    NODE_ENV:'test', VMMS_BROWSER_CHANNEL:process.env.VMMS_BROWSER_CHANNEL??'chrome',
    ...(process.env.VMMS_REPORT_VISUALS === '1' ? { VMMS_REPORT_VISUALS:'1' } : {}),
    ...(process.env.VMMS_BROWSER_UI_ONLY === '1' ? { VMMS_BROWSER_UI_ONLY:'1' } : {}),
    ...(process.env.VMMS_BROWSER_OUTPUT_NAME ? { VMMS_BROWSER_OUTPUT_NAME:process.env.VMMS_BROWSER_OUTPUT_NAME } : {}),
    ...(process.platform==='darwin'?{CHROME_EXECUTABLE:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'}:{}),
    MIGRATION_DATABASE_URL:`postgresql://fixture_owner:${password}@127.0.0.1:${port}/postgres`,
    DATABASE_URL:`postgresql://vmms_runtime:${runtimePassword}@127.0.0.1:${port}/postgres` };
  if (process.argv.includes('--upgrade-proof')) {
    const code=await new Promise((resolve,reject)=>{
      const child=spawn(process.execPath,['--import','tsx','scripts/vmms-g2-upgrade-proof.mjs'],{env,stdio:'inherit'});
      child.on('error',reject);child.on('close',resolve);
    });
    if(code!==0)process.exitCode=1;
  } else if (process.argv.includes('--role-audit')) {
    const code=await new Promise((resolve,reject)=>{
      const child=spawn(process.execPath,['--import','tsx','scripts/vmms-role-navigation-audit.mjs'],{env,stdio:'inherit'});
      child.on('error',reject);child.on('close',resolve);
    });
    if(code!==0)process.exitCode=1;
  } else if (process.argv.includes('--g2')) {
    const result=await new Promise((resolve,reject)=>{
      const child=spawn(process.execPath,['--import','tsx','scripts/g2-browser-proof.mjs',...['--run',...(process.argv.includes('--scan')?['--scan']:[]),...(process.argv.includes('--inspection')?['--inspection']:[])]],{env,stdio:'inherit'});
      child.on('error',reject);child.on('close',resolve);
    });
    if(result!==0)process.exitCode=1;
  } else if (process.argv.includes('--tests')) {
    const result=await new Promise((resolve,reject)=>{
      const child=spawn('bun',['run','test'],{env,stdio:'inherit'});
      child.on('error',reject);child.on('close',resolve);
    });
    if(result!==0)process.exitCode=1;
  } else if (process.argv.includes('--interactive')) {
    const reuseFile=process.argv.find(arg=>arg.startsWith('--reuse-accounts='))?.slice('--reuse-accounts='.length);
    const previous=reuseFile ? JSON.parse(await readFile(reuseFile,'utf8')) : null;
    const passwords=previous ? [...new Set(Object.values(previous).map(account=>account.password))] : process.env.VMMS_SYNTHETIC_PASSWORD ? [process.env.VMMS_SYNTHETIC_PASSWORD] : [];
    if(passwords.length && !/^[a-f0-9]{48}$/.test(passwords[0])) throw Error('Expected a 48-character synthetic test password.');
    if(previous && (passwords.length!==1 || !/^[a-f0-9]{48}$/.test(passwords[0]))) throw Error('Expected one shared synthetic test password.');
    Object.assign(process.env,env);
    const deviceTools = await import('./vmms-device-https.mjs');
    const deviceEndpoint = process.argv.includes('--device-https') ? deviceTools.deviceEndpoint() : undefined;
    const { startEvidenceBrowserRuntime } = await import('../apps/api/test/support/evidence-browser-runtime.ts');
    const { createServer } = await import('vite');
    const { startLocalClamAv } = await import('./vmms-local-clamav.mjs');
    console.log('Starting the local ClamAV security scanner…');
    localClamAv=await startLocalClamAv();
    interactiveRuntime=await startEvidenceBrowserRuntime({migrationDatabaseUrl:env.MIGRATION_DATABASE_URL,
      runtimeDatabaseUrl:env.DATABASE_URL,webOrigin:'http://127.0.0.1:1',deviceTestOrigin:deviceEndpoint?.origin,localStaffSignOut:true,
      includeQualityInspector:true,includePartsInventory:true,includeAllRoles:true,enableSyntheticStaffMessages:true,
      syntheticMaxUploadBytes:25 * 1024 * 1024, localClamAvPort:localClamAv.port,
      syntheticAccountPassword:passwords[0]});
    scannerController=new AbortController();
    scannerLoop=interactiveRuntime.runLocalScanner(scannerController.signal);
    const escapeHtml=value=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
    const scenarioNames=new Set([interactiveRuntime.actors.creator.username,interactiveRuntime.actors.peer.username,
      interactiveRuntime.actors.otherTenant.username]);
    const accounts=Object.values(interactiveRuntime.actors);
    const options=selected=>accounts.filter(actor=>scenarioNames.has(actor.username)===selected)
      .sort((a,b)=>interactiveRuntime.accountLabels[a.username].localeCompare(interactiveRuntime.accountLabels[b.username]))
      .map(actor=>`<option value="${escapeHtml(actor.username)}">${escapeHtml(interactiveRuntime.accountLabels[actor.username])}</option>`).join('');
    const localSignIn={name:'synthetic-local-sign-in',configureServer(server){
      server.middlewares.use((req,res,next)=>{
        const path=new URL(req.url??'/', 'http://127.0.0.1').pathname;
        if(req.method==='GET' && path==='/api/v1/auth/oidc/start') {
          res.writeHead(303,{Location:'/__local-sign-in','Cache-Control':'no-store'});res.end();return;
        }
        if(req.method!=='GET' || path!=='/__local-sign-in') return next();
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
        res.end(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Local VMMS sign in</title>
          <body><main><h1>Local synthetic staff sign in</h1><p>Use an account from the temporary accounts file printed by the runner.</p>
          <form id="login"><p><label>Staff account <select id="username"><optgroup label="Role accounts">${options(false)}</optgroup><optgroup label="Test scenarios">${options(true)}</optgroup></select></label></p>
          <p><label>Password <input id="password" type="password" autocomplete="current-password" required></label></p>
          <button>Sign in locally</button><p id="error" role="alert"></p></form></main>
          <script>document.getElementById('login').addEventListener('submit',async event=>{
            event.preventDefault();const error=document.getElementById('error');error.textContent='';
            try {
              await fetch('/api/v1/session',{credentials:'same-origin'});
              const csrf=document.cookie.split('; ').find(value=>value.startsWith('vmms_csrf='))?.slice(10);
              const response=await fetch('/api/v1/session',{method:'POST',credentials:'same-origin',
                headers:{'Content-Type':'application/json','X-CSRFToken':decodeURIComponent(csrf??'')},
                body:JSON.stringify({username:document.getElementById('username').value,password:document.getElementById('password').value})});
              if(!response.ok) {
                const detail=await response.json().catch(()=>({}));
                if(response.status===401) throw Error('Incorrect password for this selected account. Use the accounts file printed for this exact local workspace.');
                if(response.status===403) throw Error('The browser security token was rejected. Enable cookies for this local site and refresh, or open the same address in Chrome.');
                if(response.status===429) throw Error('Too many attempts. Wait 15 minutes before trying again.');
                throw Error('Sign-in could not be completed (HTTP '+response.status+'). Refresh and try again.');
              }
              location.assign('/');
            } catch(reason){error.textContent=reason.message;}
          });</script></body></html>`);
      });
    }};
    vite=await createServer({root:resolve('apps/web'),configFile:resolve('apps/web/vite.config.ts'),plugins:[localSignIn],
      server:{host:'127.0.0.1',port:0,...(deviceEndpoint?{hmr:false}:{}),proxy:{'/api':{target:interactiveRuntime.apiOrigin,changeOrigin:false}}}});
    await vite.listen();
    const origin=new URL(vite.resolvedUrls.local[0]).origin;
    interactiveRuntime.setWebOrigin(origin);
    // Create synthetic jobs through the same authenticated intake API used by staff.
    const cookies=new Map();
    const request=async(path,body)=>{
      const response=await fetch(origin+path,{method:body?'POST':'GET',headers:{Origin:origin,
        Cookie:[...cookies].map(([key,value])=>`${key}=${value}`).join('; '),
        ...(body?{'Content-Type':'application/json','X-CSRFToken':decodeURIComponent(cookies.get('vmms_csrf')??''),
          'Idempotency-Key':crypto.randomUUID()}: {})},...(body?{body:JSON.stringify(body)}:{})});
      for(const cookie of response.headers.getSetCookie()) {
        const pair=cookie.split(';',1)[0];const separator=pair.indexOf('=');
        cookies.set(pair.slice(0,separator),pair.slice(separator+1));
      }
      if(!response.ok) throw Error(`Synthetic seed request failed (${response.status}) at ${path}`);
      return response.json();
    };
    await request('/api/v1/session');
    await request('/api/v1/session',{username:interactiveRuntime.actors.creator.username,password:interactiveRuntime.actors.creator.password});
    let firstVisit;
    for (const [index,powertrainClass] of ['ICE','EV'].entries()) {
      const visit=await request(`/api/v1/sites/${interactiveRuntime.siteId}/intake-drafts`,{
        client:{kind:'new',partyKind:'organisation',name:`Synthetic Fleet ${index+1}`,phone:'',email:''},
        owner:{kind:'new',partyKind:'person',name:`Synthetic Owner ${index+1}`,phone:'',email:''},
        visitContact:{kind:'new',name:'Synthetic Driver',phone:'+233200000000',email:''},
        vehicle:{kind:'new',vin:`WVWZZZ1JZXW77880${index+1}`,registration:`SYN-${index+1}`,make:'Synthetic',model:'Test vehicle',variant:'',powertrain:powertrainClass==='EV'?'Battery':'Petrol'},
        odometerKm:100,socPercent:powertrainClass==='EV'?50:null,powertrainClass,warrantyStatus:'unknown',
        warrantyConfirmationNote:'',complaint:'Synthetic verification visit'
      });
      if(index===0)firstVisit=visit;
    }
    if(process.argv.includes('--seed-repeat-visit')&&firstVisit){
      await request(`/api/v1/sites/${interactiveRuntime.siteId}/intake-drafts`,{
        client:{kind:'existing',partyId:firstVisit.client.id},
        owner:{kind:'existing',partyId:firstVisit.owner.id},
        vehicle:{kind:'existing',vehicleId:firstVisit.vehicle.id},
        visitContact:{kind:'new',name:'Synthetic Repeat Contact',phone:'+233200000000',email:''},
        odometerKm:110,socPercent:null,powertrainClass:'ICE',warrantyStatus:'unknown',
        warrantyConfirmationNote:'',complaint:'Synthetic repeat visit for related-visit verification'
      });
    }
    if (process.argv.includes('--seed-parts-catalogue-grants')) await interactiveRuntime.grantPartsCatalogueForTest(interactiveRuntime.actors.partsInventory.id);
    if (process.argv.includes('--seed-parts-inventory')) await interactiveRuntime.seedPartsInventoryForTest();
    if (process.argv.includes('--seed-finance-examples')) await interactiveRuntime.seedBillingExamplesForTest();
    if (process.argv.includes('--seed-hr-examples')) await interactiveRuntime.seedHrExamplesForTest();
    privateDirectory=await mkdtemp(join(tmpdir(),'vmms-local-accounts-'));
    const credentials=join(privateDirectory,'accounts.json');
    const labelledAccounts=Object.fromEntries(Object.entries(interactiveRuntime.actors).map(([key,actor])=>
      [key,{...actor,roleCode:interactiveRuntime.accountRoleCodes[actor.username],
        label:interactiveRuntime.accountLabels[actor.username]}]));
    await writeFile(credentials,JSON.stringify(labelledAccounts,null,2),{mode:0o600});
    const url=`${origin}/?audience=staff`;
    console.log(`Local synthetic workspace: ${url}\nStaff credentials: ${credentials}\nPress Ctrl+C to stop and remove the disposable workspace.`);
    if (deviceEndpoint) {
      deviceServer=await deviceTools.startDeviceHttps(deviceEndpoint,origin);
      interactiveRuntime.setWebOrigin(deviceEndpoint.origin);
      console.log(`Private device link: ${deviceServer.url}\nPublic iPhone CA profile: ${deviceServer.profilePath}\nCA SHA-256: ${deviceServer.fingerprint}\nTransfer the profile to your iPhone and explicitly approve trust only after checking its fingerprint. Remove the profile after testing.`);
    } else if (!process.argv.includes('--no-open')) await exec('open',['-a','Google Chrome',url]);
    await new Promise(resolve=>{process.once('SIGINT',resolve);process.once('SIGTERM',resolve);});
  } else {
  const checks = [ ['hv-responsibilities-browser',true], ['service-requests-real-browser',true], ['work-plan-browser',true],
    ['queue-pagination-browser',true], ['evidence-browser-recovery',true], ['vehicle-learning-browser',true],
    ['finance-configuration-browser',true], ['greenfield-payroll-browser',true], ['quality-inspection-report',false], ['warranty-browser',true] ];
  if (process.argv.includes('--billing')) checks.splice(0,checks.length,['billing-postgres',false]);
  const selected=process.argv.find(arg=>arg.startsWith('--check='))?.slice('--check='.length);
  if (selected) {
    const check=checks.find(([name])=>name===selected);
    if (!check) throw Error('Unknown local browser check');
    checks.splice(0,checks.length,check);
  }
  for (const [script,optIn] of checks) {
    let testVite;
    if (script==='greenfield-payroll-browser') {
      const { createServer }=await import('vite');
      testVite=await createServer({root:resolve('apps/web'),configFile:resolve('apps/web/vite.config.ts'),server:{host:'127.0.0.1',port:0}});
      await testVite.listen();
      env.VMMS_WEB_URL=new URL(testVite.resolvedUrls.local[0]).origin;
    }
    const args=script==='billing-postgres'
      ? ['--import','tsx','--test','apps/api/test/vehicle-billing-postgres.test.ts']
      : ['--import','tsx',`scripts/${script}.mjs`,...(optIn?['--run']:[]),...(process.argv.includes('--parts')&&script==='work-plan-browser'?['--parts-only']:[])];
    const result = await new Promise((resolve,reject)=>{
      const child=spawn(process.execPath,args,{env,stdio:['ignore','pipe','pipe']});
      let output=''; child.stdout.on('data',b=>output+=b); child.stderr.on('data',b=>output+=b);
      const timer=setTimeout(()=>child.kill('SIGTERM'),300000);
      child.on('error',reject); child.on('close',code=>{clearTimeout(timer); resolve({code,output});});
    });
    if (testVite) await testVite.close();
    console.log(`${script}: ${result.code === 0 ? 'PASS' : 'FAIL'} (${result.code})`);
    if (result.code !== 0) console.error(result.output.replace(/postgres(?:ql)?:\/\/\S+/gi,'[database URL redacted]').split('\n').filter(line=>/FAILED:|Timeout|waiting for|Error:|AssertionError|expected|actual|✖|not ok/i.test(line)).slice(-12).join('\n'));
    if (result.code !== 0) process.exitCode=1;
  }
  }
} finally {
  if (deviceServer) await deviceServer.close();
  if (vite) await vite.close();
  if (scannerController) scannerController.abort();
  if (scannerLoop) await scannerLoop;
  if (interactiveRuntime) await interactiveRuntime.close();
  if (localClamAv) await localClamAv.close();
  if (privateDirectory) await rm(privateDirectory,{recursive:true,force:true});
  if (created) await docker('rm','-f',name);
}

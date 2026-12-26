// Credential-free reproduction: all API requests stay on loopback and all writes are denied.
import http from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtemp,writeFile,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const wrangler=process.argv[2],dir=await mkdtemp(resolve(tmpdir(),'vmms-wrangler-strict-fixture-'));
const account='a'.repeat(32),name='synthetic-stage-strict-fixture';
try{
 await mkdir(resolve(dir,'home'));
 await writeFile(resolve(dir,'worker.js'),'export default {fetch(){return new Response("synthetic")}}');
 await writeFile(resolve(dir,'wrangler.json'),JSON.stringify({name,main:'worker.js',compatibility_date:'2026-12-23',workers_dev:false,preview_urls:false}));
 async function run(mode,strict=true){
  const requests=[];
  const server=http.createServer((req,res)=>{
   const u=new URL(req.url,'http://127.0.0.1'),p=u.pathname;
   requests.push({method:req.method,path:p.replace(account,'[fixture-account]'),strictInheritance:u.searchParams.get('bindings_inherit')==='strict'});
   res.setHeader('Content-Type','application/json');
   function success(result){res.end(JSON.stringify({success:true,result,errors:[],messages:[]}));}
   function deny(message){res.statusCode=403;res.end(JSON.stringify({success:false,errors:[{code:10000,message}],messages:[]}));}
   if(req.method==='GET'&&p.endsWith('/workers/services/'+name)){
    if(mode==='forbidden')return deny('Synthetic permission denial');
    return success({default_environment:{environment:'production',script:{id:name,tag:'b'.repeat(32),tags:[],last_deployed_from:mode}}});
   }
   if(req.method==='GET'&&p.endsWith('/workers/scripts/'+name+'/settings'))return success({bindings:[]});
   if(req.method==='GET'&&p.endsWith('/workers/scripts/'+name+'/deployments'))return success({deployments:[]});
   if(req.method==='GET'&&p.endsWith('/user/tokens/verify'))return success({id:'c'.repeat(32),status:'active'});
   // All writes and any unknown query are rejected; never forward.
   deny('Synthetic mock denial');
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const local='http://127.0.0.1:'+server.address().port+'/client/v4';
  const args=[wrangler,'versions','upload','--config','wrangler.json',strict?'--strict':'--strict=false','--message','synthetic-review'];
  const child=spawn(process.execPath,args,{cwd:dir,env:{PATH:process.env.PATH,HOME:resolve(dir,'home'),TMPDIR:dir,CI:'true',WRANGLER_SEND_METRICS:'false',CLOUDFLARE_API_BASE_URL:local,CLOUDFLARE_ACCOUNT_ID:account,CLOUDFLARE_API_TOKEN:'synthetic-local-only-not-a-real-credential-000000000000'},stdio:['ignore','pipe','pipe']});
  let text='';child.stdout.on('data',v=>text+=v);child.stderr.on('data',v=>text+=v);
  const rc=await new Promise((r,j)=>{const timeout=setTimeout(()=>{child.kill('SIGKILL');j(Error('mock timeout'));},20000);child.on('exit',code=>{clearTimeout(timeout);r(code)});});
  await new Promise(r=>server.close(r));
  return {mode,strict,exit:rc,strictConflict:text.includes('Aborting the upload operation because of conflicts'),apiSourceWarning:text.includes('last updated via the script API'),syntheticPermissionDenial:/Synthetic permission denial|Authentication error/i.test(text),getRequests:requests.filter(r=>r.method==='GET').map(r=>r.path),rejectedMutationAttempts:requests.filter(r=>r.method!=='GET').map(r=>({method:r.method,path:r.path,strictInheritance:r.strictInheritance}))};
 }
 const a=await run('api'),b=await run('forbidden'),c=await run('api',false);
 console.log(JSON.stringify({results:[a,b,c]},null,2));
 assert.equal(a.exit,1);assert.equal(a.strictConflict,true);assert.equal(a.apiSourceWarning,true);assert.equal(a.getRequests.length,1);assert.equal(a.rejectedMutationAttempts.length,0);
 assert.equal(b.strictConflict,false);assert.equal(b.syntheticPermissionDenial,true);assert.equal(b.rejectedMutationAttempts.length,0);
 assert.equal(c.strictConflict,false);assert.equal(c.apiSourceWarning,true);assert.ok(c.rejectedMutationAttempts.every(x=>x.method==='POST'));assert.ok(c.rejectedMutationAttempts.some(x=>x.path.endsWith('/versions')&&x.strictInheritance),'Expected strict provider inheritance on local mock POST only');
 console.log('Strict CLI confirmation and provider strict inheritance are separate; every local mutation rejected.');
}finally{await rm(dir,{recursive:true,force:true});}

import {isIP} from 'node:net';
type Env={ASSETS:{fetch(request:Request):Promise<Response>};VMMS_API:{fetch(request:Request):Promise<Response>};VMMS_EDGE_TOKEN:string;CLOUDFLARE_PRODUCTION_ENABLED:string};
const host='vmms.raymond-gray.org';
const origin='https://'+host;
const apiOrigin='https://api.raymond-gray.org';
const apiLanding="<!doctype html>\n<html lang=\"en\">\n  <head>\n    <meta charset=\"utf-8\">\n    <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n    <title>Raymond Gray VMMS API</title>\n  </head>\n  <body>\n    <main>\n      <h1>Raymond Gray VMMS API</h1>\n      <p>Service status is available at <code>/api/v1/health</code>.</p>\n    </main>\n  </body>\n</html>\n";
const internal='https://vmms-production-api.internal';
const backchannel='/api/v1/auth/oidc/backchannel-logout';
const verifiedHeaders={'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'strict-origin-when-cross-origin','Strict-Transport-Security':'max-age=31536000','X-XSS-Protection':'1; mode=block'};
export function candidateNetworkKey(request:Request):string|undefined {
 const url=new URL(request.url);
 const worker=request.headers.get('cf-worker');
 // A same-zone Worker can modify x-real-ip. Reject it on regular browser
 // routes; the sole existing signed OIDC logout endpoint uses a fixed bucket.
 if(worker) return worker==='raymond-gray.org'&&url.pathname===backchannel&&request.method==='POST'?'auth-backchannel':undefined;
 const candidate=request.headers.get('cf-connecting-ip');
 return candidate&&isIP(candidate)!==0?candidate:undefined;
}
const json=(code:string,status=503)=>Response.json({error:{code,message:'The VMMS service is unavailable.'}},{status,headers:{...verifiedHeaders,'Cache-Control':'no-store'}});
function protect(r:Response,api=false){
 const h=new Headers(r.headers);for(const [k,v] of Object.entries(verifiedHeaders))h.set(k,v);
 if(api)h.set('Cache-Control','no-store');
 return new Response(r.body,{status:r.status,statusText:r.statusText,headers:h});
}
export default{
 async fetch(request:Request,env:Env):Promise<Response>{
  const url=new URL(request.url);
  if(url.origin!==origin&&url.origin!==apiOrigin)return new Response('Not Found',{status:404,headers:{...verifiedHeaders,'Cache-Control':'no-store'}});
  // This candidate is deliberately disabled in source and must not be
  // promoted/bound to production until role, secret, scanner and route gates pass.
  if(env.CLOUDFLARE_PRODUCTION_ENABLED!=='true'||!env.VMMS_EDGE_TOKEN||env.VMMS_EDGE_TOKEN.length<48)return json('VMMS_CLOUDFLARE_NOT_ENABLED');
  if(url.origin===apiOrigin){
   if(url.pathname==='/'&&(request.method==='GET'||request.method==='HEAD'))return new Response(request.method==='HEAD'?null:apiLanding,{headers:{...verifiedHeaders,'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store'}});
   if(url.pathname!=='/api/v1'&&!url.pathname.startsWith('/api/v1/'))return new Response('Not Found',{status:404,headers:{...verifiedHeaders,'Cache-Control':'no-store'}});
  }
  if(url.pathname==='/api'||url.pathname.startsWith('/api/')){
   const ip=candidateNetworkKey(request);
   if(!ip)return json('VERIFIED_INGRESS_REQUIRED',403);
   const headers=new Headers();
   for(const name of ['accept','content-type','content-length','origin','x-csrftoken','idempotency-key']){
    const value=request.headers.get(name);if(value!==null)headers.set(name,value);
   }
   const cookies=(request.headers.get('cookie')??'').split(';').map(s=>s.trim()).filter(s=>/^vmms_[A-Za-z0-9_]+=[^;]*$/.test(s));
   if(cookies.length)headers.set('cookie',cookies.join('; '));
   headers.set('x-vmms-edge-to-api',env.VMMS_EDGE_TOKEN);
   headers.set('x-vmms-verified-client-ip',ip);
   const bodyAllowed=request.method!=='GET'&&request.method!=='HEAD';
   const init:RequestInit&{duplex?:'half'}={method:request.method,headers,redirect:'manual',...(bodyAllowed&&request.body?{body:request.body,duplex:'half'}:{})};
   try{return protect(await env.VMMS_API.fetch(new Request(internal+url.pathname+url.search,init)),true);}
   catch{return json('VMMS_API_UNAVAILABLE',502);}
  }
  if(request.method!=='GET'&&request.method!=='HEAD')return new Response('Method Not Allowed',{status:405,headers:{...verifiedHeaders,Allow:'GET, HEAD'}});
  return protect(await env.ASSETS.fetch(request));
 }
};

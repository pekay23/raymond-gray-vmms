/** Local-only private service-binding proof. Not a production ingress adapter.
 * Production edge-token validation, Access and IP provenance must be recovered
 * and reviewed separately before this helper may be wired into live traffic.
 */
type Binding={fetch(request:Request):Promise<Response>};
type LocalEnv={VMMS_API?:Binding;ASSETS?:Binding;VMMS_BINDING_TEST_ONLY?:string};
const browserHeaders=['accept','authorization','content-type','cookie','idempotency-key','origin','x-csrftoken'];
const deliveryFields=['key-id','timestamp','delivery-id','body-sha256','signature'];
const vehiclePaths=new Set(['/api/v1/integrations/vehicle-services/requests','/api/v1/integrations/vehicle-services/requests/tracking']);
const platformPaths=new Set(['/api/v1/integrations/platform/vehicle-bookings','/api/v1/integrations/platform/vehicle-bookings/tracking','/api/v1/integrations/platform/vehicle-bookings/pricing']);
const responseHeaders={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
function denied(status:404|502|503,code:string){
 return Response.json({error:{code,message:'The local VMMS service is unavailable.'}},{status,headers:responseHeaders});
}
function isApi(url:URL){return url.pathname==='/api'||url.pathname.startsWith('/api/');}
/** For the private server-to-server binding only; never falls back to public fetch. */
export async function proxyPrivateVmmsApi(request:Request,binding:Binding|undefined):Promise<Response>{
 if(!binding) return denied(503,'API_BINDING_UNAVAILABLE');
 const url=new URL(request.url);
 if(!isApi(url))return denied(404,'NOT_FOUND');
 const headers=new Headers();
 const names=[...browserHeaders];
 if(request.method==='POST'&&vehiclePaths.has(url.pathname))names.push(...deliveryFields.map(field=>'x-vehicle-services-'+field));
 if(request.method==='POST'&&platformPaths.has(url.pathname))names.push(...deliveryFields.map(field=>'x-platform-'+field));
 for(const name of names){const value=request.headers.get(name);if(value!==null)headers.set(name,value);}
 const bodyAllowed=request.method!=='GET'&&request.method!=='HEAD';
 const init:RequestInit&{duplex?:'half'}={method:request.method,headers,redirect:'manual',signal:request.signal,
  ...(bodyAllowed&&request.body?{body:request.body,duplex:'half'}:{})};
 try{
  const upstream=await binding.fetch(new Request(url,init));
  const resultHeaders=new Headers(upstream.headers);
  resultHeaders.set('Cache-Control','no-store');resultHeaders.set('X-Content-Type-Options','nosniff');
  return new Response(upstream.body,{status:upstream.status,statusText:upstream.statusText,headers:resultHeaders});
 }catch{return denied(502,'API_BINDING_FAILURE');}
}
export default {
 fetch(request:Request,env:LocalEnv):Promise<Response>|Response{
  const url=new URL(request.url);
  // Dedicated local proof file, not the live web worker. No staging or production bypass.
  if(env.VMMS_BINDING_TEST_ONLY!=='true'||url.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(url.hostname))
   return denied(503,'LOCAL_BINDING_PROOF_DISABLED');
  if(isApi(url))return proxyPrivateVmmsApi(request,env.VMMS_API);
  return env.ASSETS?.fetch(request)??denied(404,'NOT_FOUND');
 }
};

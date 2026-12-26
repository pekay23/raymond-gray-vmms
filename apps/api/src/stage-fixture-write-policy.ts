// Stage-only finite exact synthetic test authorization. Never used by production.
// Never use on production/default browser paths or as a replacement for the signed VMMS envelope.
const privateOrigin="https://vmms-vehicle-services.internal";
const privatePaths=new Set(["/api/v1/integrations/vehicle-services/requests","/api/v1/integrations/vehicle-services/requests/tracking"]);
const hashShape=/^[0-9a-f]{64}$/,limit=20*60*1000;
const hex=(a:ArrayBuffer)=>[...new Uint8Array(a)].map(x=>x.toString(16).padStart(2,"0")).join("");
export const hashBytes=async(a:Uint8Array)=>hex(await crypto.subtle.digest("SHA-256",new Uint8Array(a).buffer));
const exactKeys=(x:unknown,keys:string[])=>!!x&&typeof x==="object"&&!Array.isArray(x)&&JSON.stringify(Object.keys(x).sort())===JSON.stringify([...keys].sort());
function instant(x:unknown){if(typeof x!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x))return;const ms=Date.parse(x);if(!Number.isFinite(ms)||new Date(ms).toISOString()!==x)return;return ms}
function manifest(raw:string|undefined,paths:Set<string>,now:number){if(!raw||raw.length>10000)return;try{const m=JSON.parse(raw);if(!exactKeys(m,["issuedAt","expiresAt","entries"]))return;const start=instant(m.issuedAt),end=instant(m.expiresAt);if(start===undefined||end===undefined||start>now||end<=now||end<=start||end-start>limit||!Array.isArray(m.entries)||m.entries.length<1||m.entries.length>48)return;const set=new Set<string>();for(const e of m.entries){if(!exactKeys(e,["path","sha256"])||!paths.has(e.path)||typeof e.sha256!=="string"||!hashShape.test(e.sha256))return;const k=e.path+" "+e.sha256;if(set.has(k))return;set.add(k)}return set}catch{return}}
function exactRoute(req:Request,origin:string,paths:Set<string>){const u=new URL(req.url);return u.origin===origin&&!u.username&&!u.password&&!u.search&&!u.hash&&req.method==="POST"&&paths.has(u.pathname)&&req.headers.get("content-type")?.toLowerCase().split(";")[0]?.trim()==="application/json"}
async function boundedBody(req:Request,max:number){const l=req.headers.get("content-length");if(l!==null&&(!/^\d+$/.test(l)||Number(l)>max)||!req.body)return;try{const reader=req.body.getReader(),chunks:Uint8Array[]=[];let total=0;while(true){const x=await reader.read();if(x.done)break;total+=x.value.byteLength;if(total>max){await reader.cancel();return}chunks.push(x.value)}if(!total)return;const data=new Uint8Array(total);let p=0;for(const x of chunks){data.set(x,p);p+=x.byteLength}return data}catch{return}}
function cleanRequest(req:Request,bytes:Uint8Array,strip:string[]=[]){const h=new Headers(req.headers);for(const name of strip)h.delete(name);return new Request(req.url,{method:"POST",headers:h,body:new Uint8Array(bytes).buffer})}
export type VmmsFixtureEnv={VMMS_STAGE_VEHICLE_SERVICES_ENABLED?:string;VMMS_STAGE_FIXTURE_ALLOWLIST?:string};
export async function authorizeVmmsFixture(req:Request,env:VmmsFixtureEnv,now=Date.now()):Promise<Request|undefined>{
 if(env.VMMS_STAGE_VEHICLE_SERVICES_ENABLED!=="true"||!exactRoute(req,privateOrigin,privatePaths))return;
 const allowed=manifest(env.VMMS_STAGE_FIXTURE_ALLOWLIST,privatePaths,now);if(!allowed)return;
 const p=new URL(req.url).pathname,bytes=await boundedBody(req,16*1024);if(!bytes)return;
 try{const obj=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));if(!exactKeys(obj,["payloadBase64"])||typeof obj.payloadBase64!=="string"||obj.payloadBase64.length>(p.endsWith("/tracking")?3000:12000)||!/^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(obj.payloadBase64))return;
 const raw=atob(obj.payloadBase64);if(!raw||btoa(raw)!==obj.payloadBase64)return;const digest=await hashBytes(Uint8Array.from(raw,x=>x.charCodeAt(0)));
 if(req.headers.get("x-vehicle-services-body-sha256")!==digest||!allowed.has(p+" "+digest))return;
 // Existing downstream HMAC, timestamp, key ID, delivery UUID, role/tenant/site and schema gate remain mandatory.
 return cleanRequest(req,bytes);
 }catch{return}
}

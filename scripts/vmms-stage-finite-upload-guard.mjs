// Review-only guard. GET-only metadata checks; never output raw API responses.
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {WORKER as worker, metadataFromEnv} from './vmms-stage-finite-release-metadata.mjs';

const flags=['enable_nodejs_http_server_modules','nodejs_compat'];
const STAGE_SCRIPT_TAG_HASH='53d71206ad92d90c9ba5fa1b0ed03722c534f3f1c1d39fc6f4c1694a35fae34e';
const CONFIG_KEYS=['name','main','compatibility_date','compatibility_flags','workers_dev','preview_urls','keep_vars','vars','hyperdrive','secrets'];
const existing=['OIDC_AUTH_STAGE_GATE_TOKEN','OIDC_CLIENT_SECRET','OIDC_EXPECTED_SUBJECT','SESSION_SECRET'];
const added=['STAGE_DEFAULT_SCOPE_PROBE_ID','STAGE_DEFAULT_SCOPE_PROBE_SHA256','VEHICLE_SERVICES_INTAKE_KEY_ID','VEHICLE_SERVICES_INTAKE_HMAC_SECRET','VEHICLE_SERVICES_INTAKE_ORGANISATION_ID','VEHICLE_SERVICES_INTAKE_SITE_ID','VEHICLE_SERVICES_INTAKE_ACTOR_ID'];
const baseline=[...existing,...added].sort();
const required=[...baseline,'VMMS_STAGE_FIXTURE_ALLOWLIST'].sort();
const validUuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
function ok(value,code){if(!value)throw Error(code);}
function sameSet(a,b){return Array.isArray(a)&&a.length===b.length&&[...a].sort().every((v,i)=>v===[...b].sort()[i]);}
export function validateConfig(c,m){
 ok(sameSet(Object.keys(c??{}),CONFIG_KEYS),'CONFIG_EXTRA_FIELDS');
 ok(c?.name===worker&&c.main==='src/cloudflare-staging-private.mts','CONFIG_TARGET');
 ok(c.compatibility_date==='2026-12-23'&&sameSet(c.compatibility_flags,flags),'CONFIG_COMPAT');
 ok(c.workers_dev===false&&c.preview_urls===false&&c.keep_vars===true,'CONFIG_INACTIVE');
 ok(!c.routes&&!c.triggers&&!c.services&&!c.account_id,'CONFIG_NO_EXTRA_TARGETS');
 ok(c.vars?.VMMS_STAGE_VEHICLE_SERVICES_ENABLED==='false'&&Object.keys(c.vars).length===1,'CONFIG_DISABLED');
 ok(c.hyperdrive?.length===2&&c.hyperdrive.every(x=>sameSet(Object.keys(x),['binding','id']))&&c.hyperdrive.some(x=>x.binding==='HYPERDRIVE'&&x.id===m.oldHyperdrive)&&c.hyperdrive.some(x=>x.binding==='HYPERDRIVE_VEHICLE_SERVICES_STAGE'&&x.id===m.dedicatedHyperdrive),'CONFIG_BINDINGS');
 ok(sameSet(Object.keys(c.secrets??{}),['required'])&&sameSet(c.secrets?.required,required),'CONFIG_SECRET_NAMES');
}
export function validateServiceMetadata(service,expectedTagHash=STAGE_SCRIPT_TAG_HASH){
 const script=service?.default_environment?.script;
 ok(script?.id===worker&&service.default_environment.environment==='production'&&typeof script.tag==='string'&&/^[a-f0-9]{32}$/.test(script.tag)&&createHash('sha256').update(script.tag,'utf8').digest('hex')===expectedTagHash,'SERVICE_TARGET_DRIFT');
 ok(script.last_deployed_from==='api','SERVICE_SOURCE_UNEXPECTED');
}
export function validateCurrentSettings(settings,m){
 ok(settings?.compatibility_date==='2026-12-23'&&sameSet(settings.compatibility_flags,flags),'SETTINGS_COMPAT_DRIFT');
 const b=settings?.bindings;
 validateVersion({resources:{bindings:b,script_runtime:settings}},'seed',m);
}
export function validateDeployment(d,sub,m){
 const latest=(d?.deployments??d)?.[0];
 ok(latest?.versions?.length===1&&latest.versions[0].version_id===m.rollbackVersion&&latest.versions[0].percentage===100,'ACTIVE_STAGE_VERSION_DRIFT');
 ok(sub?.enabled===false&&sub?.previews_enabled===false,'PUBLIC_ROUTE_DRIFT');
}
export function validateVersion(v,mode,m){
 const b=v?.resources?.bindings;
 const rt=v?.resources?.script_runtime;
 ok(rt?.compatibility_date==='2026-12-23'&&sameSet(rt.compatibility_flags,flags),'VERSION_COMPAT');
 const names=b?.filter(x=>x.type==='secret_text').map(x=>x.name);
 const expected=mode==='rollback'?baseline:required;
 ok(sameSet(names,expected),'VERSION_SECRET_NAMES');
 const h=b.filter(x=>x.type==='hyperdrive');
 ok(h.length===2&&h.some(x=>x.name==='HYPERDRIVE'&&x.id===m.oldHyperdrive)&&h.some(x=>x.name==='HYPERDRIVE_VEHICLE_SERVICES_STAGE'&&x.id===m.dedicatedHyperdrive),'VERSION_HYPERDRIVE_DRIFT');
 const disabled=b.filter(x=>x.type==='plain_text'&&x.name==='VMMS_STAGE_VEHICLE_SERVICES_ENABLED'&&x.text==='false');
 ok(disabled.length===1&&b.length===expected.length+3,'CANDIDATE_NOT_EXACTLY_DISABLED');
 ok(!rt.observability||rt.observability.enabled===false,'STAGE_LOGS_UNEXPECTED');
}
export function validateSeedProvenance(oldVersion,seed,m){
 validateVersion(oldVersion,'rollback',m);validateVersion(seed,'seed',m);
 const etag=oldVersion?.resources?.script?.etag;
 ok(typeof etag==='string'&&etag.length>0&&seed?.resources?.script?.etag===etag,'SEED_CODE_PROVENANCE_DRIFT');
 ok(oldVersion?.resources?.script?.last_deployed_from==='wrangler'&&oldVersion?.metadata?.source==='wrangler'&&seed?.resources?.script?.last_deployed_from==='api'&&seed?.metadata?.source==='api'&&seed?.annotations?.['workers/message']==='Approved finite stage disabled manifest seed 20261226'&&seed?.annotations?.['workers/tag']==='finite-stage-disabled-seed-20261226','SEED_SOURCE_PROVENANCE_DRIFT');
}
export function validateLatestSeed(latest,seed,seedId){
 ok(validUuid(latest?.id)&&validUuid(seedId)&&Number.isInteger(latest.number)&&Number.isInteger(seed?.number)&&latest.id===seedId&&latest.number===seed.number,'SEED_NOT_LATEST');
}
export async function readMetadataResponse(response,label){
 const payload=await response.json().catch(()=>null);
 const code=Number.isInteger(payload?.errors?.[0]?.code)&&payload.errors[0].code>=100&&payload.errors[0].code<=999999?String(payload.errors[0].code):'NONE';
 ok(response.ok,label+'_HTTP_'+response.status+'_CODE_'+code);
 ok(payload?.success===true,label+'_FAILED_CODE_'+code);return payload.result;
}
async function main(){
 const mode=process.argv[2],seedId=process.env.SECRET_SEED_VERSION,sha=process.env.GITHUB_SHA,m=metadataFromEnv();
 ok(mode==='before'||mode==='after','MODE');
 ok(process.env.CLOUDFLARE_ACCOUNT_ID===m.account&&typeof process.env.CLOUDFLARE_API_TOKEN==='string'&&process.env.CLOUDFLARE_API_TOKEN.length>20,'CREDENTIAL_CONFIG');
 ok(validUuid(seedId)&&seedId!==m.rollbackVersion&&/^[a-f0-9]{40}$/.test(sha??''),'REVIEW_INPUTS');
 validateConfig(JSON.parse(await readFile(new URL('../apps/api/wrangler.stage-finite-candidate.generated.json',import.meta.url),'utf8')),m);
 const base='/accounts/'+m.account+'/workers/scripts/'+worker;
 async function getPath(path,label){
  const response=await fetch('https://api.cloudflare.com/client/v4'+path,{method:'GET',headers:{Authorization:'Bearer '+process.env.CLOUDFLARE_API_TOKEN},signal:AbortSignal.timeout(30000)});
  return readMetadataResponse(response,label);
 }
 const get=suffix=>getPath(base+suffix,'CLOUDFLARE_METADATA');
 validateDeployment(await get('/deployments'),await get('/subdomain'),m);
 const oldVersion=await get('/versions/'+m.rollbackVersion);
 ok(oldVersion.number===11&&createHash('sha256').update(oldVersion.resources.script.etag,'utf8').digest('hex')==='90f8e641ecb319ae77c94b3aee0743728b0cc88f6b978ec5ebe84784c346267a','BASELINE_CODE_DRIFT');
 const seed=await get('/versions/'+seedId); validateSeedProvenance(oldVersion,seed,m);ok(seed.number===12,'SEED_NUMBER_DRIFT');
 const latest=(await get('/versions'))?.items?.[0];
 ok(validUuid(latest?.id)&&Number.isInteger(latest.number)&&Number.isInteger(seed.number),'VERSION_LIST');
 if(mode==='before'){
  validateLatestSeed(latest,seed,seedId);
  const service=await getPath('/accounts/'+m.account+'/workers/services/'+worker,'SERVICE_METADATA');validateServiceMetadata(service);
  validateCurrentSettings(await getPath(base+'/settings','SCRIPT_SETTINGS'),m);
  console.log('Expected API-origin seed conflict independently verified; all other local configuration and stage binding gates passed.');
 }
 else{
  ok(latest.id!==seedId&&latest.id!==m.rollbackVersion&&latest.number===seed.number+1,'UPLOAD_SEQUENCE_DRIFT');
  const version=await get('/versions/'+latest.id);validateVersion(version,'candidate',m);
  ok(version.annotations?.['workers/message']==='Verified finite disabled stage candidate '+sha,'UPLOAD_REVIEW_MESSAGE_DRIFT');
  console.log('Inactive stage version independently verified without traffic promotion.');
 }
 console.log('Stage metadata guard passed; existing rollback deployment still 100%, no public preview route.');
}
if(process.argv[1]===fileURLToPath(import.meta.url))main().catch(e=>{console.error('Stage guard stopped:',typeof e.message==='string'&&/^[A-Z0-9_]+$/.test(e.message)?e.message:'UNEXPECTED');process.exitCode=1;});

// API-only release. No migrations, web deployments, or secret changes.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {stripVTControlCharacters} from 'node:util';

assert.equal(process.env.GITHUB_ACTIONS,'true');
const sha=process.env.GITHUB_SHA??'';
assert.match(sha,/^[0-9a-f]{40}$/);
assert.equal(process.env.GITHUB_REF_NAME,'vmms-oidc-diagnostics-'+sha);
const previous='6b201a76-5125-4377-800f-22aceb910360';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const config=['--config','apps/api/wrangler.production.jsonc'];
function wrangler(args) {
  const r=spawnSync('bunx',['wrangler',...args],{encoding:'utf8',maxBuffer:16*1024*1024,
    env:{...process.env,WRANGLER_SEND_METRICS:'false'}});
  if(r.status!==0) throw new Error('Wrangler operation failed');
  return stripVTControlCharacters(r.stdout);
}
function active() {
  const deployments=JSON.parse(wrangler(['deployments','list',...config,'--json']));
  const d=deployments.sort((a,b)=>b.created_on.localeCompare(a.created_on))[0];
  assert.equal(d.versions.length,1);
  assert.equal(d.versions[0].percentage,100);
  return d.versions[0].version_id;
}
function bindings(id) {
  assert.match(id,uuid);
  const list=JSON.parse(wrangler(['versions','view',id,...config,'--json'])).resources.bindings;
  const b=new Map(list.map(x=>[x.name,x]));
  for(const n of ['VMMS_EDGE_TOKEN','SESSION_SECRET','OIDC_CLIENT_SECRET']) assert.equal(b.get(n)?.type,'secret_text');
  assert.equal(b.get('AUTH_PRODUCTION')?.service,'raymond-gray-auth');
  assert.equal(b.get('HYPERDRIVE')?.id,'7786e1e6bd8f49ffa966902cbe610a4d');
  // Compare binding identities and types only. Never print binding values.
  return list.map(x=>[x.name,x.type,x.service??null,x.id??null]).sort((a,b)=>a[0].localeCompare(b[0]));
}
function activate(id) {
  assert.match(id,uuid);
  wrangler(['versions','deploy',id+'@100%',...config,'--yes','--message','VMMS OIDC diagnostics '+sha]);
  assert.equal(active(),id);
}
async function smoke() {
  for(const [path,check] of [
    ['/api/v1/health',body=>body.status==='ready'],
    ['/api/v1/session',body=>body.authenticated===false],
  ]) {
    const response=await fetch('https://vmms.raymond-gray.org'+path,{
      redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(15000),
    });
    if(response.status===403 && response.headers.get('cf-mitigated')==='challenge') {
      await response.body?.cancel();
      console.log('Hosted public smoke challenged. Independent browser health verification is required.');
      return;
    }
    console.log('Public smoke',path,response.status);
    assert.equal(response.status,200);
    assert.ok(check(await response.json()));
  }
}
let stage='preflight';
try {
  assert.equal(active(),previous);
  const originalBindings=bindings(previous);
  stage='upload';
  const raw=wrangler(['versions','upload',...config,'--tag',sha.slice(0,12),'--message','VMMS OIDC diagnostics '+sha]);
  const id=raw.match(/(?:Worker Version ID|Version ID):\s*([0-9a-f-]{36})/i)?.[1];
  assert.ok(id,'Uploaded version ID missing');
  stage='binding-comparison';
  assert.deepEqual(bindings(id),originalBindings);
  assert.equal(active(),previous);
  try {
    stage='activation';
    activate(id);
    stage='public-smoke';
    await smoke();
  } catch(error) {
    if(active()!==previous) activate(previous);
    throw error;
  }
  console.log('API diagnostics activated and health verified. Version:',id);
} catch {
  console.error('API diagnostics release stopped at',stage,'Inspect deployment metadata before retrying.');
  process.exitCode=1;
}

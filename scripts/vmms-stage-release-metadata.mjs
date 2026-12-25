// Public-safe deployment configuration generation. Actual identifiers are protected environment variables.
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
export const WORKER='raymond-gray-vmms-api-staging';
const PINNED='433fe30abeefa050f2822c39516019a9e855394a4df29f41fe0a41e4ebff5804';
const id=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
function ok(v,code){if(!v)throw Error(code);}
export function metadataHash(m){return createHash('sha256').update(JSON.stringify([m.account,m.oldHyperdrive,m.dedicatedHyperdrive,m.rollbackVersion,WORKER]),'utf8').digest('hex');}
export function validateMetadata(m,expected=PINNED){
 ok(m&&Object.keys(m).sort().join(',')==='account,dedicatedHyperdrive,oldHyperdrive,rollbackVersion','METADATA_FIELDS');
 ok(id(m.account)&&id(m.oldHyperdrive)&&id(m.dedicatedHyperdrive)&&m.oldHyperdrive!==m.dedicatedHyperdrive&&uuid(m.rollbackVersion),'METADATA_FORMAT');
 ok(metadataHash(m)===expected,'METADATA_CHECKSUM');
 return Object.freeze({...m});
}
export function metadataFromEnv(){return validateMetadata(JSON.parse(process.env.VMMS_STAGE_RELEASE_METADATA_JSON??'null'));}
export function generateConfig(template,m){
 ok(template.name===WORKER&&template.workers_dev===false&&template.preview_urls===false&&template.vars?.VMMS_STAGE_VEHICLE_SERVICES_ENABLED==='false','TEMPLATE_TARGET');
 ok(template.hyperdrive?.length===2&&template.hyperdrive[0].binding==='HYPERDRIVE'&&template.hyperdrive[0].id==='0'.repeat(32)&&template.hyperdrive[1].binding==='HYPERDRIVE_VEHICLE_SERVICES_STAGE'&&template.hyperdrive[1].id==='0'.repeat(31)+'1','TEMPLATE_BINDINGS');
 const c=structuredClone(template);c.hyperdrive[0].id=m.oldHyperdrive;c.hyperdrive[1].id=m.dedicatedHyperdrive;return c;
}
async function main(){
 const m=metadataFromEnv();const u=new URL('../apps/api/wrangler.stage-inactive-template.json',import.meta.url);const t=JSON.parse(await readFile(u,'utf8'));
 const out=new URL('../apps/api/wrangler.stage-inactive-candidate.generated.json',import.meta.url);
 await writeFile(out,JSON.stringify(generateConfig(t,m),null,2)+'\n',{mode:0o600,flag:'wx'});
 console.log('Exact pinned stage metadata validated; generated ephemeral configuration (not printed).');
}
if(process.argv[1]===fileURLToPath(import.meta.url))main().catch(e=>{console.error('Stage config generation stopped:',typeof e.message==='string'&&/^[A-Z0-9_]+$/.test(e.message)?e.message:'UNEXPECTED');process.exitCode=1;});

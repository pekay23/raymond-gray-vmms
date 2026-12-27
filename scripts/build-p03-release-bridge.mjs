// Build an isolated bridge from the exact previously released source.
import {mkdtempSync,readFileSync,writeFileSync,symlinkSync,existsSync,copyFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
const baseline='ffc014df23532cc634d3955a4a72ad678d96dbe2';
const target=mkdtempSync(join(tmpdir(),'vmms-p03-bridge-'));
const archive=spawnSync('git',['archive',baseline],{maxBuffer:128*1024*1024});
assert.equal(archive.status,0,'Released source must be available locally');
const unpack=spawnSync('tar',['-x','-C',target],{input:archive.stdout,maxBuffer:1024*1024});
assert.equal(unpack.status,0,'Could not extract released source');
for(const path of ['node_modules','apps/api/node_modules']) {
  if(existsSync(resolve(path))) symlinkSync(resolve(path),join(target,path),'dir');
}
const file=join(target,'apps/api/src/cloudflare-production-candidate.ts');
let src=readFileSync(file,'utf8');
function replace(from,to){assert.ok(src.includes(from),'Bridge source changed: '+from);src=src.replace(from,to);}
replace('IN (171,172) AS migrated','IN (172,173,174) AS migrated');
replace('IN ($1::text[],$2::text[]) AS exact_ledger','IN ($1::text[],$2::text[],$3::text[]) AS exact_ledger');
replace('productionLedger.slice(0,-1)]','productionLedger.slice(0,-2),productionLedger.slice(0,-1)]');
replace("WHEN (SELECT count(*) FROM public.schema_migrations)=172 THEN '377_vehicle_intake_battery_and_corrections.sql' ELSE '376_system_administrator_role.sql'","WHEN (SELECT count(*) FROM public.schema_migrations)=174 THEN '379_staff_verified_enrollment.sql' WHEN (SELECT count(*) FROM public.schema_migrations)=173 THEN '378_staff_site_access_lifecycle.sql' ELSE '377_vehicle_intake_battery_and_corrections.sql'");
replace('((SELECT count(*) FROM public.schema_migrations)=172) AS battery_column','((SELECT count(*) FROM public.schema_migrations) IN (172,173,174)) AS battery_column');
writeFileSync(file,src);
copyFileSync('apps/api/src/cloudflare-production-ledger.ts',join(target,'apps/api/src/cloudflare-production-ledger.ts'));
console.log(target);

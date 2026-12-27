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
// The old API cannot enforce partner boundaries or the new management MFA policy.
// Keep newly introduced role assignments unavailable while the bridge is active.
const workforce=join(target,'apps/api/src/workforce.ts');
let work=readFileSync(workforce,'utf8');
const oldGuard="if (!profile.rowCount) throw new ApiError(409,'ROLE_NOT_ASSIGNABLE','Choose an active role that the Head can assign.');";
assert.ok(work.includes(oldGuard));
work=work.replace(oldGuard,`if (!profile.rowCount || !['head-service-centre','ev-team-lead','ice-team-lead','supervisor',
  'technician-engineer-trainee','service-advisor','quality-inspector','parts-inventory','warranty-customer-support',
  'finance-billing','compliance-records-hr'].includes(body.roleCode)) throw new ApiError(409,'ROLE_NOT_ASSIGNABLE','This role requires the current staff access service.');`);
writeFileSync(workforce,work);
const identity=join(target,'apps/api/src/identity.ts');
let auth=readFileSync(identity,'utf8');
const scopeLine='  const scope={actorId:person.id,organisationId:membership.organisationId,siteId};';
assert.ok(auth.includes(scopeLine));
auth=auth.replace(scopeLine,scopeLine+`\n  const partner=await scoped(pool,scope,async client=>(await client.query(\`SELECT 1 FROM public.staff_role_placements
    WHERE organisation_id=$1 AND site_id=$2 AND staff_user_id=$3 AND state='active'
      AND role_code IN ('partner-administrator','partner-technician') LIMIT 1\`,[scope.organisationId,siteId,person.id])).rowCount);
  if(partner) throw new ApiError(403,'PARTNER_SCOPE_REQUIRED','Partner access requires the current staff access service.');`);
writeFileSync(identity,auth);
copyFileSync('apps/api/src/cloudflare-production-ledger.ts',join(target,'apps/api/src/cloudflare-production-ledger.ts'));
console.log(target);

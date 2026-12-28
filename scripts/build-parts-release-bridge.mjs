// Build the previously reviewed source with a schema-prefix gate for the
// additive migration window. No deployment occurs here.
import {mkdtempSync,readFileSync,writeFileSync,symlinkSync,existsSync,unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {reviewedProductionLedger} from '../apps/api/src/reviewed-production-ledger.ts';
const baseline='7e6c10fb3939cc109e93370ad7ccd011c0319c92';
const target=mkdtempSync(join(tmpdir(),'vmms-parts-bridge-'));
const archive=join(target,'baseline.tar');
assert.equal(spawnSync('git',['archive','--format=tar','--output',archive,baseline]).status,0,'Reviewed baseline source is required.');
assert.equal(spawnSync('tar',['-xf',archive,'-C',target]).status,0);
unlinkSync(archive);
for(const p of ['node_modules','apps/api/node_modules'])if(existsSync(resolve(p)))symlinkSync(resolve(p),join(target,p),'dir');
const path=join(target,'apps/api/src/cloudflare-production-candidate.ts');
let src=readFileSync(path,'utf8');
function replace(a,b){assert.ok(src.includes(a),'Baseline gate changed: '+a);src=src.replace(a,b);}
replace('(SELECT count(*) FROM public.schema_migrations)=176 AS migrated',
 `(SELECT count(*) FROM public.schema_migrations) BETWEEN 176 AND ${reviewedProductionLedger.length} AS migrated`);
replace('FROM public.schema_migrations)=$1::text[] AS exact_ledger',
 'FROM public.schema_migrations)=($1::text[])[1:(SELECT count(*)::int FROM public.schema_migrations)] AS exact_ledger');
replace('scoped_rls_forced`,[productionLedger]','scoped_rls_forced`,['+JSON.stringify(reviewedProductionLedger)+']');
writeFileSync(path,src);
console.log(target);

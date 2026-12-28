// Build the released API with a narrowly extended schema gate for the additive
// G2 migration window. This creates a temporary review artifact only.
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,symlinkSync,existsSync,unlinkSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {reviewedProductionLedger} from '../apps/api/src/reviewed-production-ledger.ts';

const baseline='68848ca5ac80f492ad29b7bbf9eb04eb7de5f95a';
assert.equal(reviewedProductionLedger.at(-1),'397_runtime_migration_ledger_readonly.sql');
const baselineCount=reviewedProductionLedger.indexOf('393_g2_technical_scope_reviews.sql');
assert.ok(baselineCount>0);
const target=mkdtempSync(join(tmpdir(),'vmms-g2-bridge-'));
try {
 const archive=join(target,'baseline.tar');
 const run=(cmd,args)=>assert.equal(spawnSync(cmd,args,{stdio:'pipe'}).status,0,cmd+' failed');
 run('git',['archive','--format=tar','--output',archive,baseline]);
 run('tar',['-xf',archive,'-C',target]);unlinkSync(archive);
 for(const p of ['node_modules','apps/api/node_modules'])
  if(existsSync(resolve(p)))symlinkSync(resolve(p),join(target,p),'dir');
 const path=join(target,'apps/api/src/cloudflare-production-candidate.ts');
 let src=readFileSync(path,'utf8');
 const replace=(a,b)=>{assert.ok(src.includes(a),'Released baseline gate changed');src=src.replace(a,b);};
 replace('(SELECT count(*) FROM public.schema_migrations)=${reviewedProductionLedger.length} AS migrated',
  '(SELECT count(*) FROM public.schema_migrations) BETWEEN '+baselineCount+' AND '+reviewedProductionLedger.length+' AS migrated');
 replace('FROM public.schema_migrations)=$1::text[] AS exact_ledger',
  'FROM public.schema_migrations)=($1::text[])[1:(SELECT count(*)::int FROM public.schema_migrations)] AS exact_ledger');
 replace('scoped_rls_forced`,[reviewedProductionLedger]','scoped_rls_forced`,['+JSON.stringify(reviewedProductionLedger)+']');
 writeFileSync(path,src);
 console.log(target);
} catch(error){rmSync(target,{recursive:true,force:true});throw error;}

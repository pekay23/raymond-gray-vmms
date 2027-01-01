import test from 'node:test';
import assert from 'node:assert/strict';
import {localMigrationLedger} from '../apps/api/src/local-migration-ledger.ts';
import {migrationChecksums} from '../apps/api/src/migration-checksums.ts';
import {requireOrphanMetadata,requireOrphanRole,requireExactLedger,requireNoRoleConnections} from './staff-ui-proof-recovery-guards.mjs';
import {names,employeeWorkerHyperdrive} from './staff-ui-proof-common.mjs';

const id='a'.repeat(32),sha='b'.repeat(40);
const hd={id,name:names.hyperdrive,caching:{disabled:true},origin:{scheme:'postgresql',
 host:'ep-ancient-snow-bjasmex7.c-3.eu-west-2.aws.neon.tech',port:5432,database:names.database,user:names.role}};
const base=()=>({workerAbsent:true,authSettings:{bindings:[]},authSchedules:{schedules:[]},
 configs:[structuredClone(hd)],confirmedId:id});
test('orphan metadata accepts only exact disabled staging resources',()=>{
 assert.equal(requireOrphanMetadata(base()),id);
 assert.equal(requireOrphanMetadata({...base(),configs:[],confirmedId:'none'}),null);
 for(const change of [
  x=>x.workerAbsent=false,x=>x.authSchedules.schedules.push('* * * * *'),
  x=>x.authSettings.bindings.push({name:'VMMS_SCOPED_LOGOUT_RECEIVER'}),
  x=>x.confirmedId='none',x=>x.confirmedId='c'.repeat(32),
  x=>x.configs.push(structuredClone(hd)),x=>x.configs[0].id=employeeWorkerHyperdrive,
  x=>x.configs[0].caching.disabled=false,x=>x.configs[0].origin.host='other.invalid',
  x=>x.configs[0].origin.database='production',x=>x.configs[0].origin.user='owner',
  x=>x.configs[0].origin.port=5433,x=>x.configs[0].origin.scheme='mysql'
 ]){
  const x=base();change(x);assert.throws(()=>requireOrphanMetadata(x));
 }
});
test('orphan role requires exact source marker and restricted owner/ledger state',async()=>{
 const row={db:names.database,owner:names.owner,ledger:true,restricted:true,no_memberships:true,
  marker:'vmms-ui-proof-bootstrap:'+sha};
 const ledger=localMigrationLedger.map(name=>({name,sha256:migrationChecksums[name]}));
 const db=r=>({async query(sql){return sql.startsWith('SELECT name,sha256')
  ?{rows:ledger}:{rowCount:r?1:0,rows:r?[r]:[]};}});
 await requireOrphanRole(db(row),sha);
 for(const patch of [{db:'other'},{owner:'other'},{ledger:false},{restricted:false},
  {no_memberships:false},{marker:'other'}])
  await assert.rejects(requireOrphanRole(db({...row,...patch}),sha));
 await assert.rejects(requireOrphanRole(db(null),sha));
 await assert.rejects(requireOrphanRole(db(row),'invalid'));
});

test('ledger drift and live connections stop recovery',async()=>{
 const ledger=localMigrationLedger.map(name=>({name,sha256:migrationChecksums[name]}));
 const db=rows=>({async query(){return {rows};}});
 await requireExactLedger(db(ledger));
 await assert.rejects(requireExactLedger(db(ledger.slice(0,-1))));
 await assert.rejects(requireExactLedger(db([...ledger,{name:'999_unexpected.sql',sha256:'x'}])));
 const changed=structuredClone(ledger);changed[1].sha256='wrong';
 await assert.rejects(requireExactLedger(db(changed)));
 await requireNoRoleConnections({async query(){return {rowCount:0};}});
 await assert.rejects(requireNoRoleConnections({async query(){return {rowCount:1};}}));
});

test('privileged operations require a successful verify job on the exact SHA',async()=>{
 const {mkdtemp,writeFile,rm}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {join,resolve}=await import('node:path');
 const {spawnSync}=await import('node:child_process');
 const dir=await mkdtemp(join(tmpdir(),'vmms-verify-guard-'));
 try{
  await writeFile(join(dir,'gh'),`#!/usr/bin/env bash
if [ "$2" = list ]; then printf '%s' "$MOCK_RUNS"; else printf '%s' "$MOCK_JOBS"; fi
`,{mode:0o755});
  const run=(operation,runs,jobs,confirm=sha)=>spawnSync('bash',[resolve('scripts/staff-ui-proof-require-verification.sh')],{
   env:{...process.env,PATH:dir+':'+process.env.PATH,GITHUB_SHA:sha,VMMS_UI_PROOF_CONFIRM_SHA:confirm,
    VMMS_UI_PROOF_OPERATION:operation,MOCK_RUNS:JSON.stringify(runs),MOCK_JOBS:JSON.stringify({jobs})},stdio:'ignore'}).status;
  const good={databaseId:1,headSha:sha,status:'completed',conclusion:'success',event:'workflow_dispatch'};
  for(const op of ['bootstrap','enable','recover-partial']){
   assert.equal(run(op,[good],[{name:'verify',conclusion:'success'}]),0);
   assert.notEqual(run(op,[good],[{name:'hosted-public-review',conclusion:'success'},{name:'verify',conclusion:'skipped'}]),0);
   assert.notEqual(run(op,[{...good,headSha:'c'.repeat(40)}],[{name:'verify',conclusion:'success'}]),0);
   assert.notEqual(run(op,[good],[{name:'verify',conclusion:'failure'}]),0);
  }
  for(const op of ['disable','retire']){
   assert.equal(run(op,[],[]),0);
   assert.notEqual(run(op,[],[],'wrong'),0);
  }
  assert.notEqual(run('unexpected',[],[]),0);
 }finally{await rm(dir,{recursive:true,force:true});}
});

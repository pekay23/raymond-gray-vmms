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

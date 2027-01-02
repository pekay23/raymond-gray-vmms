import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reusableControlSql} from './staff-ui-reusable-control.js';
const id='10000000-0000-4000-8000-000000000001';
test('control SQL rejects unbounded or injectable input',()=>{
 for(const n of [0,21,-1,1.2])assert.throws(()=>reusableControlSql('open',id,n));
 assert.throws(()=>reusableControlSql('close',id+"'; DROP ROLE x;--"));
 assert.throws(()=>reusableControlSql('close',id,1));
});
test('control SQL pins owner, role, ledger, audit and bounded expiry',()=>{
 const sql=reusableControlSql('open',id,20);
 for(const value of ['raymond_gray_vmms_employee_stage','vmms_staging_owner','pg_advisory_xact_lock',
  'pg_stat_activity','VALID UNTIL','Operation conflict','State changed since operation'])assert.ok(sql.includes(value));
 assert.ok(reusableControlSql('close',id).includes('NOLOGIN'));
 assert.ok(reusableControlSql('check-drained',id).includes('Role not drained'));
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validatePayableStatement } from '../src/vehicle-payroll-payables.js';
const base={id:'00000000-0000-4000-8000-000000000001',employee_id:'00000000-0000-4000-8000-000000000002',
 calculation_id:'00000000-0000-4000-8000-000000000003',currency_code:'GHS',base_minor:'300000',top_up_minor:'10000',
 deductions_minor:'20000',net_minor:'290000',revision:1};
test('balanced salary and calculated top-up preserve source statement',()=>{
 const row=validatePayableStatement(base);assert.equal(row.net_minor,290000n);assert.equal(row.top_up_minor,10000n);
});
test('corrected, unbalanced and unlinked statements cannot post',()=>{
 for(const [change,code] of [[{revision:2},'CORRECTION_REVIEW_REQUIRED'],[{net_minor:'300000'},'STATEMENT_UNBALANCED']] as const)
  assert.throws(()=>validatePayableStatement({...base,...change}),error=>{assert.equal((error as {code?:string}).code,code);return true;});
 assert.throws(()=>validatePayableStatement({...base,calculation_id:null}));
});

test('payable amounts require exact non-negative database integers',()=>{
 for(const amount of [null,true,-1n,'-1','1.5',1.5,9007199254740992,'9223372036854775808'])
  assert.throws(()=>validatePayableStatement({...base,top_up_minor:amount}));
 assert.throws(()=>validatePayableStatement({...base,base_minor:'9223372036854775807',top_up_minor:'1'}),
  error=>{assert.equal((error as {code?:string}).code,'STATEMENT_AMOUNT_LIMIT');return true;});
 const maximum=validatePayableStatement({...base,base_minor:'9223372036854775806',top_up_minor:'1',
  deductions_minor:'0',net_minor:'9223372036854775807'});
 assert.equal(maximum.base_minor+maximum.top_up_minor,9223372036854775807n);
});

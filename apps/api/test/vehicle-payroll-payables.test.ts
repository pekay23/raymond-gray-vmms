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

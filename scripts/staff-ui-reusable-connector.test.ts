import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {reusableConnectorCommand,requireReusableReceipt,reusableReceiptQuery} from './staff-ui-reusable-connector.js';
test('connector commands contain individual statements without transaction wrappers',()=>{
 for(const action of ['open','close','check-drained','seed','retire'] as const){
  const id=randomUUID(),cmd=reusableConnectorCommand(action,id,action==='open'?20:0);
  assert.equal(cmd.database_name,'raymond_gray_vmms_employee_stage');
  assert.ok(cmd.sql_statements.every(s=>!s.startsWith('BEGIN;')&&!s.endsWith('COMMIT;')));
  assert.ok(cmd.sql_statements.at(-2)?.startsWith('DO $'));
  assert.ok(cmd.sql_statements.at(-1)?.startsWith('SELECT operation_id'));
  assert.ok(reusableReceiptQuery(action,id).includes(id));
  requireReusableReceipt([{operation_id:id,action}],action,id);
  assert.throws(()=>requireReusableReceipt([],action,id));
 }
 assert.throws(()=>reusableConnectorCommand('initialize',randomUUID()));
 assert.throws(()=>reusableConnectorCommand('open',"bad",20));
});

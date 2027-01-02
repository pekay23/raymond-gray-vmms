// Only converts the fixed, locally generated owner SQL. No connector calls.
import {reusableControlSql,type ControlAction} from './staff-ui-reusable-control.js';
import {reusableFixtureSql} from './staff-ui-reusable-fixture.js';
export function reusableConnectorCommand(
 action:ControlAction|'seed'|'retire',operationId:string,minutes=0
){
 if(action==='initialize')throw Error('Initialization requires the protected bootstrap transaction');
 if((action==='seed'||action==='retire')&&minutes!==0)throw Error('Unexpected duration');
 const sql=action==='seed'||action==='retire'?reusableFixtureSql(action,operationId):
  reusableControlSql(action,operationId,minutes);
 const tag=action==='seed'||action==='retire'?'$fixture$':'$control$';
 const start=sql.indexOf('DO '+tag),end=sql.lastIndexOf('END '+tag+';');
 if(!sql.startsWith('BEGIN;')||start<0||end<start||!sql.slice(end).trimEnd().endsWith('COMMIT;'))
  throw Error('Unexpected generated transaction');
 // Prefix contains only fixed SELECT statements from our own builders.
 const prefix=sql.slice('BEGIN;'.length,start).split(';').map(s=>s.trim()).filter(Boolean);
 if(prefix.some(s=>!s.startsWith('SELECT ')))throw Error('Unexpected transaction prefix');
 const block=sql.slice(start,end+('END '+tag+';').length);
 if(sql.slice(end+('END '+tag+';').length).trim()!=='COMMIT;')throw Error('Unexpected transaction suffix');
 // Pass directly as sql_statements to run_sql_transaction. Do not wrap in BEGIN/COMMIT.
 return {project_id:'solitary-wind-26014964',branch_id:'br-twilight-king-bjoj02wg',
  database_name:'raymond_gray_vmms_employee_stage',role_name:'vmms_staging_owner',
  sql_statements:[...prefix,block,receiptSql(action,operationId)]};
}
export function requireReusableReceipt(
 rows:Record<string,unknown>[],action:string,operationId:string
){
 if(rows.length!==1||rows[0]?.operation_id!==operationId||rows[0]?.action!==action)
  throw Error('Exact owner receipt required');
}
export function reusableReceiptQuery(action:ControlAction|'seed'|'retire',operationId:string){
 // Validate UUID and action through the builders before constructing a fixed query.
 reusableConnectorCommand(action,operationId,action==='open'?1:0);
 return receiptSql(action,operationId);
}
function receiptSql(action:ControlAction|'seed'|'retire',operationId:string){
 const table=action==='seed'||action==='retire'?'vmms_ui_fixture_receipts':'vmms_ui_pilot_control_audit';
 return `SELECT operation_id::text,action FROM public.${table} WHERE operation_id='${operationId}'::uuid`;
}

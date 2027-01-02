// Owner transaction fragments. The caller owns protected password creation and
// Hyperdrive transfer. Never pass a password to these functions.
import {readFile} from 'node:fs/promises';
import {reusableControlSql} from './staff-ui-reusable-control.js';
const sql=(name:string)=>readFile(new URL('./sql/'+name,import.meta.url),'utf8');
const fragment=(transaction:string)=>transaction.replace(/^BEGIN;\n/,'').replace(/\nCOMMIT;$/,'');
export async function reusableProvisionFragment(operationId:string){
 // Execute after creating the marked NOLOGIN role, in the SAME owner transaction.
 return [fragment(reusableControlSql('initialize',operationId)),
  await sql('staff-ui-reusable-grants.sql'),await sql('staff-ui-proof-queue-guard.sql')].join('\n');
}
export async function reusableDecommissionSql(operationId:string){
 // Cloudflare Worker/Hyperdrive removal must already be independently verified.
 // This transaction refuses a live role or an unretired synthetic fixture.
 return `BEGIN;
${fragment(reusableControlSql('check-drained',operationId))}
SELECT set_config('app.organisation_id','c02b4b5b-8b6f-4a31-8c09-1c81a9b90011',true),
 set_config('app.site_id','c02b4b5b-8b6f-4a31-8c09-1c81a9b90012',true);
DO $retire$ BEGIN
 IF EXISTS(SELECT 1 FROM public.staff_users WHERE id IN
  ('c02b4b5b-8b6f-4a31-8c09-1c81a9b90013','c02b4b5b-8b6f-4a31-8c09-1c81a9b90014') AND active)
 OR EXISTS(SELECT 1 FROM public.staff_identities WHERE staff_user_id IN
  ('c02b4b5b-8b6f-4a31-8c09-1c81a9b90013','c02b4b5b-8b6f-4a31-8c09-1c81a9b90014'))
 OR EXISTS(SELECT 1 FROM public.memberships WHERE site_id='c02b4b5b-8b6f-4a31-8c09-1c81a9b90012' AND active)
 OR EXISTS(SELECT 1 FROM public.staff_invitation_actions WHERE organisation_id='c02b4b5b-8b6f-4a31-8c09-1c81a9b90011'
  AND site_id='c02b4b5b-8b6f-4a31-8c09-1c81a9b90012' AND state IN ('queued','processing'))
 THEN RAISE EXCEPTION 'Retired synthetic fixture required'; END IF;
END $retire$;
${await sql('staff-ui-proof-queue-guard-retire.sql')}
${await sql('staff-ui-reusable-revoke-grants.sql')}
DROP ROLE vmms_staff_ui_proof_worker;
COMMIT;`;
}

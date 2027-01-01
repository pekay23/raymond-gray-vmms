import {createRequire} from 'node:module';
import {changeStaffUiFixture} from './staff-ui-proof-fixture.js';
const pg=createRequire(new URL('../apps/api/package.json',import.meta.url))('pg') as typeof import('pg');
const operation=process.argv[2];
if(process.env.VMMS_UI_PROOF_APPROVED!=='isolated-synthetic-only'||!process.env.VMMS_STAFF_UI_OWNER_URI||
  (operation!=='check'&&operation!=='seed'&&operation!=='retire'))process.exit(1);
const pool=new pg.Pool({connectionString:process.env.VMMS_STAFF_UI_OWNER_URI,connectionTimeoutMillis:15000});
try{await changeStaffUiFixture(pool,operation);}catch{process.exitCode=1;}finally{await pool.end();}

import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {changeSyntheticCatchmentFixture} from './catchment-stage-fixture.js';
assert.equal(process.env.VMMS_CATCHMENT_STAGE_FIXTURE,'approved-synthetic-only');
const operation=process.argv[2];
assert.ok(operation==='seed'||operation==='retire');
const pg=createRequire(new URL('../apps/api/package.json',import.meta.url))('pg');
const pool=new pg.Pool({connectionString:(await readFile(process.env.VMMS_EMPLOYEE_STAGE_OWNER_URL_FILE!,'utf8')).trim()});
try{await changeSyntheticCatchmentFixture(pool,operation);console.log('Synthetic fixture '+operation+' recorded.');}
finally{await pool.end();}

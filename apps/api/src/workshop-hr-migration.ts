import {readFile,readdir} from 'node:fs/promises';
import type {PoolClient} from 'pg';
import {assertMigrationChecksum,assertReviewedManifest,migrationPlan} from './migration-plan.js';
import {localMigrationLedger} from './local-migration-ledger.js';
import {catchmentProductionLedger,workshopHrProductionLedger} from './reviewed-production-ledger.js';
import {migrationChecksums} from './migration-checksums.js';

// This helper does not select a database or authorize a production release.
// The protected release caller must verify the compatible bridge and identity.
export async function applyWorkshopHrMigrationBatch(client:PoolClient) {
  const directory=new URL('../migrations/',import.meta.url);
  const files=(await readdir(directory)).filter(n=>n.endsWith('.sql')).sort();
  assertReviewedManifest(files,localMigrationLedger);
  const approved=workshopHrProductionLedger;
  const tail=approved.slice(catchmentProductionLedger.length);
  if(approved.at(-1)!=='407_intake_evidence_reference_fix.sql' || tail.length!==6 ||
     tail[0]!=='402_staff_invitation_actions.sql') throw Error('Unexpected reviewed migration boundary.');
  const sql=new Map<string,string>();
  for(const name of approved) {
    const content=await readFile(new URL(name,directory),'utf8');
    assertMigrationChecksum(name,content,migrationChecksums);
    sql.set(name,content);
  }
  await client.query('BEGIN');
  try {
    await client.query("SET LOCAL lock_timeout='5s'");
    await client.query("SET LOCAL statement_timeout='60s'");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('vmms-schema-migration',0))");
    const ledger=await client.query<{name:string}>('SELECT name FROM public.schema_migrations ORDER BY name COLLATE "C"');
    const applied=ledger.rows.map(row=>row.name);
    const pending=migrationPlan(approved,applied);
    if(applied.length!==catchmentProductionLedger.length ||
       pending.length!==tail.length || pending.some((name,index)=>name!==tail[index]))
      throw Error('The exact reviewed 401 baseline is required.');
    for(const name of pending) {
      await client.query(sql.get(name)!);
      await client.query('INSERT INTO public.schema_migrations(name) VALUES($1)',[name]);
    }
    await client.query('COMMIT');
    return pending;
  } catch(error) {
    await client.query('ROLLBACK').catch(()=>undefined);
    throw error;
  }
}

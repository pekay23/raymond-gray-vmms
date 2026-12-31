import { fileURLToPath } from 'node:url';
import { readFile,readdir } from 'node:fs/promises';
import { config as loadEnv } from 'dotenv';
import pg from 'pg';
import { z } from 'zod';
import { migrationPlan, assertReviewedManifest, assertMigrationChecksum, assertCatchmentProductionBaseline } from '../src/migration-plan.js';
import { edgeReadProductionLedger } from '../src/reviewed-production-ledger.js';
import { localMigrationLedger } from '../src/local-migration-ledger.js';
import { migrationChecksums } from '../src/migration-checksums.js';

loadEnv({path:fileURLToPath(new URL('../../../.env',import.meta.url)),quiet:true});
const migrationTarget=process.env.VMMS_MIGRATION_TARGET??'non-production';
const release=process.env.VMMS_MIGRATION_RELEASE;
const catchmentRelease=release==='401-service-catchment';
const productionLedger=catchmentRelease?localMigrationLedger:edgeReadProductionLedger;
if (process.env.NODE_ENV==='production' && migrationTarget!=='production') throw new Error('Production migration requires VMMS_MIGRATION_TARGET=production after review.');
if (migrationTarget==='production' && process.env.NODE_ENV!=='production') throw new Error('Production migrations require NODE_ENV=production.');
if (!['non-production','production'].includes(migrationTarget)) throw new Error('VMMS_MIGRATION_TARGET must be non-production or production.');
const url=z.url().parse(process.env.MIGRATION_DATABASE_URL);
if (migrationTarget==='production') {
  if (!catchmentRelease && release!=='400-edge-personal-read') throw new Error('An explicitly reviewed migration release is required.');
  const target=new URL(url);
  if (target.hostname.includes('-pooler') || !target.hostname.endsWith('.neon.tech')) throw new Error('Production migrations require a direct Neon connection.');
  if (decodeURIComponent(target.pathname.slice(1))!=='raymond_gray_vmms') throw new Error('Production migrations must target the raymond_gray_vmms database.');
  if (process.env.VMMS_MIGRATION_BRANCH_ID!=='br-ancient-fire-bjnkcr4r') throw new Error('Production migrations must target the reviewed VMMS Production branch.');
}
const directory=new URL('../migrations/',import.meta.url);
const files=(await readdir(directory)).filter(name=>name.endsWith('.sql')).sort();
assertReviewedManifest(files,migrationTarget==='production'?productionLedger:localMigrationLedger);
const contents=new Map<string,string>();
for (const name of files) {
  const sql=await readFile(new URL(name,directory),'utf8');
  assertMigrationChecksum(name,sql,migrationChecksums);
  contents.set(name,sql);
}
const pool=new pg.Pool({connectionString:url});
const client=await pool.connect();
try {
  await client.query("SELECT pg_advisory_lock(hashtextextended('vmms-schema-migration',0))");
  const existing=await client.query("SELECT rolsuper,rolbypassrls,rolcanlogin FROM pg_roles WHERE rolname='vmms_runtime'");
  if (!existing.rows.length && migrationTarget==='production') throw new Error('Provision the least-privilege vmms_runtime role before production migrations.');
  if (existing.rows.length && (existing.rows[0].rolsuper || existing.rows[0].rolbypassrls || !existing.rows[0].rolcanlogin)) throw new Error('vmms_runtime must be a login role without superuser or row-level-security bypass privileges.');
  if (!existing.rows.length) await client.query("CREATE ROLE vmms_runtime LOGIN PASSWORD 'vmms_runtime_local_development_only' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS");
  if (migrationTarget==='production') {
    const identity=await client.query("SELECT current_user='vmms_migrator' AS approved");
    if (identity.rows[0]?.approved!==true) throw new Error('The 400 release requires the existing vmms_migrator owner identity.');
    const table=await client.query("SELECT to_regclass('public.schema_migrations') IS NOT NULL AS present");
    if (table.rows[0]?.present!==true) throw new Error('Production migration ledger is missing.');
  } else {
    await client.query('CREATE TABLE IF NOT EXISTS public.schema_migrations(name text PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())');
  }
  const ledger=await client.query<{name:string}>('SELECT name FROM public.schema_migrations ORDER BY name COLLATE "C"');
  const pending=migrationPlan(files,ledger.rows.map(row=>row.name));
  if (migrationTarget==='production') {
    // Never initialize or repair a production database from an unknown baseline.
    if (catchmentRelease) {
      // The bridge must already be active. Only the exact 400 baseline or an
      // already applied 401 is accepted; never apply intervening migrations.
      assertCatchmentProductionBaseline(files,ledger.rows.map(row=>row.name),process.env.VMMS_CATCHMENT_BRIDGE_VERIFIED==='true');
    } else if (ledger.rows.length<edgeReadProductionLedger.length-1 || ledger.rows.length>edgeReadProductionLedger.length || pending.some(name=>name!=='400_edge_personal_partner_hr_read.sql')) throw new Error('Production ledger is not the exact reviewed 399/400 baseline.');
    const role=await client.query("SELECT rolcanlogin AND NOT(rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolinherit) AS safe FROM pg_roles WHERE rolname='vmms_cf_runtime'");
    if (role.rows[0]?.safe!==true) throw new Error('Provision the restricted vmms_cf_runtime role before production migrations.');
  }
  for (const name of pending) {
    const sql=contents.get(name)!;
    await client.query('BEGIN');
    try {
      if (migrationTarget==='production') {
        await client.query("SET LOCAL lock_timeout='5s'");
        await client.query("SET LOCAL statement_timeout='60s'");
      }
      await client.query(sql);
      await client.query('INSERT INTO public.schema_migrations(name) VALUES($1)',[name]);
      await client.query('COMMIT');
      process.stdout.write(`Applied ${name}\n`);
    } catch(error) {await client.query('ROLLBACK');throw error;}
  }
} finally {
  await client.query("SELECT pg_advisory_unlock(hashtextextended('vmms-schema-migration',0))");
  client.release();await pool.end();
}

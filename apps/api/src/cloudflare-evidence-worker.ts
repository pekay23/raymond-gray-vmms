import { makePool, type Database } from './db.js';
import { CloudflareEvidenceStore, type PrivateR2Bucket } from './cloudflare-evidence-store.js';
import { BoundClamAvScanner, type PrivateScannerBinding } from './cloudflare-evidence-scanner.js';
import { processNextEvidenceScanJob, type EvidenceScanQueries, type EvidenceServices } from './evidence.js';

/**
 * Each claim and completion commits separately. No database transaction is held
 * during object reads or scanning. The dedicated login must explicitly assume
 * the existing NOLOGIN capability role for each operation.
 */
export function restrictedEvidenceQueries(pool: Database, expectedLogin: string): EvidenceScanQueries {
  return { async query(sql, values) {
    if (sql !== 'SELECT * FROM public.claim_evidence_scan_job($1)' &&
      sql.trim() !== 'SELECT public.complete_evidence_scan_job($1,$2,$3,$4,$5,$6,$7,$8) AS completed')
      throw new Error('Unsupported evidence worker query.');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE vmms_evidence_worker');
      const check = await client.query(`SELECT current_user='vmms_evidence_worker'
        AND session_user=$1
        AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname=session_user AND rolcanlogin
          AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolbypassrls OR rolreplication))
        AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname=current_user AND NOT rolcanlogin
          AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolbypassrls OR rolreplication))
        AND (SELECT count(*) FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname=session_user))=1
        AND NOT has_schema_privilege(current_user,'public','CREATE')
        AND NOT has_schema_privilege(session_user,'public','CREATE')
        AND NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
          WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f')
          AND (has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
            OR has_any_column_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
            OR has_table_privilege(session_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
            OR has_any_column_privilege(session_user,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')))
        AND has_function_privilege(current_user,'public.claim_evidence_scan_job(integer)','EXECUTE')
        AND has_function_privilege(current_user,'public.complete_evidence_scan_job(uuid,uuid,text,text,text,text,text,timestamptz)','EXECUTE')
        AS allowed`, [expectedLogin]);
      if (check.rows[0]?.allowed !== true) throw new Error('Evidence worker database identity is not restricted.');
      const result = await client.query(sql, values);
      await client.query('COMMIT');
      return { rows: result.rows as Record<string, unknown>[] };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally { client.release(); }
  } };
}

export function cloudflareEvidenceServices(bucket: PrivateR2Bucket, scanner: PrivateScannerBinding): EvidenceServices {
  if (!bucket || !scanner) throw new Error('Private evidence bindings are required.');
  return { store: new CloudflareEvidenceStore(bucket), scanner: new BoundClamAvScanner(scanner),
    maxUploadBytes: 10 * 1024 * 1024, allowedMediaTypes: new Set(), async close() {} };
}

type WorkerEnv = {
  EVIDENCE_CANDIDATE_ENABLED?: string;
  HYPERDRIVE?: { connectionString: string };
  EVIDENCE_BUCKET?: PrivateR2Bucket;
  EVIDENCE_SCANNER?: PrivateScannerBinding;
};

// Candidate entry point only. No public route or production binding is configured.
export default {
  async fetch(): Promise<Response> { return new Response('Not found', { status: 404 }); },
  async scheduled(_event: unknown, env: WorkerEnv): Promise<void> {
    if (env.EVIDENCE_CANDIDATE_ENABLED !== 'true' || !env.HYPERDRIVE?.connectionString
      || !env.EVIDENCE_BUCKET || !env.EVIDENCE_SCANNER) throw new Error('Evidence candidate is not configured.');
    const pool = makePool(env.HYPERDRIVE.connectionString);
    try {
      const services = cloudflareEvidenceServices(env.EVIDENCE_BUCKET, env.EVIDENCE_SCANNER);
      await processNextEvidenceScanJob(restrictedEvidenceQueries(pool, 'vmms_cf_evidence_worker'), services);
    } finally { await pool.end(); }
  },
};

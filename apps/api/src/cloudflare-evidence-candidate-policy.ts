import { CloudflareEvidenceStore, type PrivateR2Bucket } from './cloudflare-evidence-store.js';
import { BoundClamAvScanner, type PrivateScannerBinding } from './cloudflare-evidence-scanner.js';
import type { EvidenceServices } from './evidence.js';

type CandidateBindings = {
  EVIDENCE_CANDIDATE_ENABLED?: string;
  EVIDENCE_ALLOWED_MEDIA_TYPES?: string;
  EVIDENCE_BUCKET?: PrivateR2Bucket | undefined;
  EVIDENCE_SCANNER?: PrivateScannerBinding | undefined;
};

/** Review entry point only. No production configuration binds this entry point. */
export function candidateEvidence(env: CandidateBindings): EvidenceServices | null {
  if (env.EVIDENCE_CANDIDATE_ENABLED !== 'true') return null;
  const types = (env.EVIDENCE_ALLOWED_MEDIA_TYPES ?? '').split(',').map(s => s.trim().toLowerCase());
  if (!types.length || types.some(t => !/^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/.test(t))
    || new Set(types).size !== types.length
    || typeof env.EVIDENCE_BUCKET?.get !== 'function' || typeof env.EVIDENCE_BUCKET?.put !== 'function'
    || typeof env.EVIDENCE_BUCKET?.delete !== 'function' || typeof env.EVIDENCE_SCANNER?.fetch !== 'function')
    throw new Error('Explicit evidence policy and private bindings are required.');
  return {
    store: new CloudflareEvidenceStore(env.EVIDENCE_BUCKET),
    scanner: new BoundClamAvScanner(env.EVIDENCE_SCANNER),
    maxUploadBytes: 10 * 1024 * 1024,
    allowedMediaTypes: new Set(types),
    async close() {},
  };
}

// Limit the exception to the existing, independently authorised API routes.
// Unknown paths and methods remain blocked by the production ingress rule.
const id = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const site = `/api/v1/sites/${id}`;
const allowed: ReadonlyArray<[string, RegExp]> = [
  ['POST', new RegExp(`^${site}/evidence/intents$`)],
  ['POST', new RegExp(`^${site}/work-orders/${id}/evidence(?:/intents)?$`)],
  ['POST', new RegExp(`^${site}/my-tasks/${id}/${id}/evidence/intents$`)],
  ['GET', new RegExp(`^${site}/evidence/intents/${id}$`)],
  ['GET', new RegExp(`^${site}/evidence/${id}(?:/download)?$`)],
  ['PUT', new RegExp(`^${site}/evidence/intents/${id}/content$`)],
  ['GET', new RegExp(`^${site}/documents/${id}/download$`)],
  ['GET', new RegExp(`^${site}/my-tasks/${id}/${id}/work-evidence$`)],
];
export function candidateEvidencePath(method: string, path: string): boolean {
  return allowed.some(([verb, pattern]) => method === verb && pattern.test(path));
}

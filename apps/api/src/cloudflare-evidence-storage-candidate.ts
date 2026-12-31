import { CloudflareEvidenceStore, type PrivateR2Bucket } from './cloudflare-evidence-store.js';
import { evidenceApiStorageHandler } from './cloudflare-evidence-api-store.js';

type Env = { EVIDENCE_STORAGE_CANDIDATE_ENABLED?: string; EVIDENCE_BUCKET?: PrivateR2Bucket };

// Private service binding only. The checked-in configuration has no public route.
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (env.EVIDENCE_STORAGE_CANDIDATE_ENABLED !== 'true' || !env.EVIDENCE_BUCKET)
      return new Response(null, { status: 503 });
    return evidenceApiStorageHandler(new CloudflareEvidenceStore(env.EVIDENCE_BUCKET))(request);
  },
};

import { createEdgeReadHandler, type Env } from './cloudflare-edge-read-bridge.js';
import { type PrivateEvidenceApiBindings } from './cloudflare-evidence-api-policy.js';
import { parseEvidenceCandidatePolicy } from './cloudflare-evidence-api-policy.js';
import { BoundClamAvScanner } from './cloudflare-evidence-scanner.js';
import { BoundEvidenceApiStore } from './cloudflare-evidence-api-store.js';

type CandidateEnv = Env & PrivateEvidenceApiBindings;

// Review entry point only. Its checked-in configuration has no route or bindings.
// The production bridge uses its own default handler without this resolver.
export default {
  async fetch(request: Request, env: CandidateEnv): Promise<Response> {
    if (env.EVIDENCE_CANDIDATE_ENABLED !== 'true')
      return Response.json({ error: { code: 'EVIDENCE_CANDIDATE_NOT_READY' } }, { status: 503 });
    return createEdgeReadHandler(candidateEnv => {
      const bindings = candidateEnv as CandidateEnv;
      const policy = parseEvidenceCandidatePolicy(bindings);
      if (!bindings.EVIDENCE_STORAGE || !bindings.EVIDENCE_SCANNER)
        throw new Error('Private evidence bindings are required.');
      return { policy, services: { store: new BoundEvidenceApiStore(bindings.EVIDENCE_STORAGE),
        scanner: new BoundClamAvScanner(bindings.EVIDENCE_SCANNER), maxUploadBytes: policy.maxUploadBytes,
        allowedMediaTypes: policy.allowedMediaTypes, async close() {} } };
    }).fetch(request, env);
  },
};

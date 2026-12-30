import { createHvProductionApi, type HvProductionApiEnv } from './cloudflare-hv-candidate.js';
import { candidateEvidence, candidateEvidencePath } from './cloudflare-evidence-candidate-policy.js';

// No production Wrangler configuration points to this review entry point.
export default createHvProductionApi(
  env => candidateEvidence(env as HvProductionApiEnv & Parameters<typeof candidateEvidence>[0]),
  candidateEvidencePath,
);

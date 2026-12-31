import type { PrivateScannerBinding } from './cloudflare-evidence-scanner.js';
import type { EvidenceCandidatePolicy } from './routes.js';

export type PrivateEvidenceApiBindings = {
  EVIDENCE_CANDIDATE_ENABLED?: string;
  EVIDENCE_POLICY_REFERENCE?: string;
  EVIDENCE_MAX_UPLOAD_BYTES?: string;
  EVIDENCE_ALLOWED_MEDIA_TYPES?: string;
  EVIDENCE_STORAGE?: PrivateScannerBinding;
  EVIDENCE_SCANNER?: PrivateScannerBinding;
};

// Values must be supplied by the separately reviewed deployment. This parser
// validates syntax and bounds; it cannot establish the authority of a reference.
export function parseEvidenceCandidatePolicy(env: PrivateEvidenceApiBindings): EvidenceCandidatePolicy {
  const reference = env.EVIDENCE_POLICY_REFERENCE?.trim() ?? '';
  const size = env.EVIDENCE_MAX_UPLOAD_BYTES ?? '';
  const media = (env.EVIDENCE_ALLOWED_MEDIA_TYPES ?? '').split(',').map(x => x.trim().toLowerCase());
  if (!reference || reference.length > 160 || !/^\d+$/.test(size) ||
    media.some(x => x.split('/').length !== 2 || x.split('/').some(p => !/^[a-z0-9][a-z0-9.+-]*$/.test(p))) ||
    new Set(media).size !== media.length) throw new Error('Evidence candidate policy is incomplete.');
  const maxUploadBytes = Number(size);
  if (!Number.isSafeInteger(maxUploadBytes) || maxUploadBytes < 1024 || maxUploadBytes > 10 * 1024 * 1024)
    throw new Error('Evidence candidate size is outside the supported range.');
  return { reference, maxUploadBytes, allowedMediaTypes: new Set(media) };
}

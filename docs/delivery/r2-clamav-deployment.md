# Evidence storage and malware scanning deployment

Production evidence storage uses a private Cloudflare R2 bucket through the existing S3-compatible adapter. Configure `VMMS_EVIDENCE_R2_ENDPOINT`, `VMMS_EVIDENCE_R2_BUCKET`, `VMMS_EVIDENCE_R2_ACCESS_KEY_ID`, `VMMS_EVIDENCE_R2_SECRET_ACCESS_KEY`, and `VMMS_EVIDENCE_S3_REGION=auto` in the API secret store. The legacy `VMMS_EVIDENCE_S3_*` names remain supported for local and compatible providers.

ClamAV is not deployed inside a Cloudflare Worker. It runs as a private scanner service reachable only by the API/worker network. Configure `VMMS_EVIDENCE_CLAMAV_HOST`, `VMMS_EVIDENCE_CLAMAV_PORT`, and the bounded timeout. Connection failure, timeout, malformed response, or infection remains quarantined and unavailable.

Local verification uses the `evidence` compose profile with S3Mock and ClamAV. R2 production configuration must be verified with synthetic objects before evidence uploads are enabled. No public bucket, raw object URL, or scanner bypass is permitted.

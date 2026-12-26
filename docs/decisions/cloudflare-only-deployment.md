# Cloudflare-only deployment boundary

VMMS deployment automation is limited to Cloudflare Workers and Pages. Railway configuration and the legacy nginx proxy have been removed from the active repository so they cannot be selected accidentally by a build or hosting operator.

The API remains a Node-compatible service behind the approved Cloudflare integration boundary. Production deployment is still gated by the CI verification jobs, the explicit Cloudflare readiness variable, production API health, and reviewed secrets. No production credentials or traffic were changed by this decision.

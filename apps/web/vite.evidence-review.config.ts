import { mergeConfig } from "vite";
import cloudflareConfig from "./vite.cloudflare.config.ts";

// Review build only. Production continues to use vite.cloudflare.config.ts.
export default mergeConfig(cloudflareConfig, {
  define: { "import.meta.env.VITE_VMMS_EVIDENCE_ENABLED": JSON.stringify("true") },
  build: { outDir: "dist/evidence-review" },
});

import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss(), cloudflare()],
  define: { "import.meta.env.VITE_VMMS_EVIDENCE_ENABLED": JSON.stringify("false") },
  build: {
    outDir: "dist",
  },
});

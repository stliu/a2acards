import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig(({ isSsrBuild }) => ({
  plugins: [react(), tailwindcss()],
  build: {
    // The server build renders the app pages in scripts/prerender-seo.mjs. It is not deployed.
    outDir: isSsrBuild ? "src/generated/ssr" : "dist",
    copyPublicDir: !isSsrBuild,
    sourcemap: false,
  },
  ssr: { noExternal: ["lucide-react"] },
}));

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.dirname(fileURLToPath(import.meta.url));
export default defineConfig(({ mode }) => ({
  root,
  plugins: [react(), tailwindcss()],
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: {
      "@": path.resolve(root, "../../src"),
      "@eval/renderer": path.resolve(
        root,
        `${mode === "baseline" ? "Baseline" : mode === "plain" ? "Plain" : "Candidate"}.tsx`,
      ),
    },
  },
  build: {
    outDir: path.resolve(root, `../../.cache/mmx-markdown-build/${mode}`),
    emptyOutDir: true,
    manifest: true,
    rollupOptions: { input: path.join(root, mode === "compare" ? "index.html" : "size.html") },
  },
}));

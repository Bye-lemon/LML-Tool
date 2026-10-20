import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
import process from "node:process";
export default defineConfig({
  root: process.cwd(),
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path.resolve("src") } },
  cacheDir: "node_modules/.vite-tokei-preview",
  optimizeDeps: {
    entries: ["tests/fixtures/tokei-charts-preview.html"],
    include: [
      "react",
      "react-dom/client",
      "react/jsx-runtime",
      "recharts",
      "use-sync-external-store/shim/with-selector",
      "@tanstack/charts",
      "@tanstack/charts/react",
      "@tanstack/charts/polar",
      "@tanstack/charts/scales/band",
      "@tanstack/charts/scales/linear",
      "@tanstack/charts/tooltip",
    ],
  },
  server: { host: "127.0.0.1", port: 1433, strictPort: true, watch: null, hmr: false },
});

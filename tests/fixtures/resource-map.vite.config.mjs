import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath, URL } from "node:url";

export default defineConfig({
  base: "./",
  root: fileURLToPath(new URL("../..", import.meta.url)),
  cacheDir: "node_modules/.vite-resource-map",
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("../../src", import.meta.url)) } },
  optimizeDeps: {
    noDiscovery: true,
    include: [
      "react",
      "react/jsx-runtime",
      "react/jsx-dev-runtime",
      "react-dom/client",
      "@antv/g6",
      "@tanstack/react-query",
      "lucide-react",
      "motion/react",
      "clsx",
      "tailwind-merge",
      "class-variance-authority",
      "@radix-ui/react-slot",
      "@radix-ui/react-tooltip",
    ],
  },
  server: { host: "127.0.0.1", port: 5175, strictPort: true },
  build: {
    outDir: "output/resource-map-compare/site",
    emptyOutDir: false,
    rolldownOptions: { input: ["tests/fixtures/resource-map-preview.html", "tests/fixtures/dll-graph-preview.html"] },
  },
});

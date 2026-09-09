import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import { fileURLToPath } from "url";
import { browserDependencies } from "./scripts/browser-dependencies.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function vendorChunk(id) {
  if (!id.includes("node_modules")) return undefined;
  if (id.includes("pdfjs-dist")) return "pdf";
  if (id.includes("page-agent") || id.includes("@page-agent")) return "page-agent";
  if (
    id.includes("@codemirror") ||
    id.includes("@uiw/react-codemirror") ||
    id.includes("@lezer") ||
    id.includes("style-mod") ||
    id.includes("w3c-keyname")
  )
    return "codemirror";
  if (id.includes("@tanstack/react-query") || id.includes("@tanstack/query-core")) return "query";
  if (id.includes("recharts") || id.includes("d3-")) return "charts";
  if (id.includes("embla-carousel")) return "carousel";
  if (id.includes("konva") || id.includes("react-konva")) return "konva";
  if (id.includes("zod")) return "zod";
  if (id.includes("@radix-ui")) return "radix";
  if (id.includes("react-dom") || id.includes("react-router") || id.includes("/react/")) return "react";
  return undefined;
}

export default defineConfig(({ mode }) => ({
  base: "./",
  plugins: [browserDependencies(), react(), tailwindcss()],
  worker: { format: "es" },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  test: {
    environment: "jsdom",
    include: ["tests/**/*.{test.mjs,test.ts,test.tsx}"],
    setupFiles: ["tests/setup.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.d.ts", "src/main.tsx"],
    },
  },
  clearScreen: false,
  define: {
    global: "globalThis",
  },
  server: {
    port: 5173,
    strictPort: true,
    watch: { ignored: ["**/.venv/**"] },
  },
  build: {
    outDir: "dist",
    target: "esnext",
    minify: true,
    sourcemap: mode !== "production",
    rollupOptions: {
      output: {
        manualChunks: vendorChunk,
        onlyExplicitManualChunks: false,
      },
    },
  },
}));

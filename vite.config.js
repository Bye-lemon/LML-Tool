import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function vendorChunk(id) {
  if (!id.includes("node_modules")) return undefined;
  if (id.includes("pdfjs-dist")) return "pdf";
  if (id.includes("page-agent") || id.includes("@page-agent")) return "page-agent";
  if (id.includes("@codemirror") || id.includes("@uiw/react-codemirror")) return "codemirror";
  if (id.includes("@tanstack/react-query")) return "query";
  if (id.includes("zod")) return "zod";
  if (id.includes("@radix-ui")) return "radix";
  if (id.includes("react-dom") || id.includes("react-router") || id.includes("/react/")) return "react";
  return undefined;
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss()],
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
    // Windows + Tauri: cargo locks target/*.exe; Vite must not fs.watch them (EBUSY).
    watch: {
      ignored: [
        "**/src-tauri/target/**",
        "**/src-tauri/gen/**",
        "**/.git/**",
        "**/node_modules/**",
      ],
    },
  },
  build: {
    outDir: "dist",
    target: "esnext",
    minify: true,
    sourcemap: mode !== "production",
    rollupOptions: {
      output: {
        manualChunks: vendorChunk,
      },
    },
  },
}));

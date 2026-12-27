import { defineConfig } from "vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import { fileURLToPath } from "url";
import { browserDependencies } from "./scripts/browser-dependencies.mjs";
import { REACT_COMPILER_FILES } from "./scripts/react-compiler-scope.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const reactCompiler = reactCompilerPreset();
reactCompiler.rolldown.filter.id = {
  include: REACT_COMPILER_FILES.map((file) => `**/${file}`),
};

function vendorChunk(id) {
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
  if (id.includes("@tanstack/charts") || id.includes("d3-")) return "charts";
  if (id.includes("embla-carousel")) return "carousel";
  if (id.includes("konva") || id.includes("react-konva")) return "konva";
  if (id.includes("zod")) return "zod";
  if (id.includes("@ui-sdk")) return "ui-sdk";
  if (id.includes("react-dom") || id.includes("react-router") || id.includes("/react/")) return "react";
  return null;
}

export default defineConfig(({ mode }) => ({
  base: "./",
  plugins: [browserDependencies(), react(), babel({ presets: [reactCompiler] }), tailwindcss()],
  worker: { format: "es" },
  // Ignore standalone previews and exported HTML when discovering app dependencies.
  optimizeDeps: { entries: ["index.html"] },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  test: {
    pool: "vmThreads",
    maxWorkers: 1,
    environment: "jsdom",
    include: ["tests/**/*.{test.mjs,test.ts,test.tsx}"],
    setupFiles: ["tests/setup.ts"],
    fakeTimers: {
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "setImmediate",
        "clearImmediate",
        "Date",
        "requestAnimationFrame",
        "cancelAnimationFrame",
        "requestIdleCallback",
        "cancelIdleCallback",
        "queueMicrotask",
      ],
    },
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
    rolldownOptions: {
      input: {
        main: path.resolve(__dirname, "index.html"),
        voiceOverlay: path.resolve(__dirname, "voice-overlay.html"),
        trayPopover: path.resolve(__dirname, "tray-popover.html"),
      },
      output: {
        codeSplitting: {
          groups: [
            {
              test: /node_modules/,
              debugName: "vendor",
              name: vendorChunk,
            },
          ],
        },
      },
    },
  },
}));

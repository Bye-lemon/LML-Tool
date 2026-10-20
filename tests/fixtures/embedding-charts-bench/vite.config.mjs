import { defineConfig } from "vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import babel from "@rolldown/plugin-babel";
import { REACT_COMPILER_FILES } from "../../../scripts/react-compiler-scope.mjs";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
import process from "node:process";
const engine = process.env.EMBEDDING_CHART_ENGINE || "recharts";
const compiler = reactCompilerPreset();
compiler.rolldown.filter.id = { include: REACT_COMPILER_FILES.map((file) => `**/${file}`) };
export default defineConfig({
  root: process.cwd(),
  plugins: [react(), ...(engine === "production" ? [babel({ presets: [compiler] })] : []), tailwindcss()],
  resolve: { alias: { "@": path.resolve("src") } },
  build: {
    outDir: `output/embedding-charts-bench/${engine}`,
    emptyOutDir: false,
    manifest: true,
    rollupOptions: { input: path.resolve(`tests/fixtures/embedding-charts-bench/${engine}.html`) },
  },
  preview: {
    host: "127.0.0.1",
    port: engine === "recharts" ? 1435 : engine === "production" ? 1438 : 1436,
    strictPort: true,
  },
});

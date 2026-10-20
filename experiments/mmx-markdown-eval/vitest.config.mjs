import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export default defineConfig({
  root,
  plugins: [react()],
  resolve: { dedupe: ["react", "react-dom"], alias: { "@": path.join(root, "src") } },
  test: {
    pool: "threads",
    maxWorkers: 1,
    environment: "jsdom",
    include: ["experiments/mmx-markdown-eval/behavior-check.tsx"],
    setupFiles: ["tests/setup.ts"],
  },
});

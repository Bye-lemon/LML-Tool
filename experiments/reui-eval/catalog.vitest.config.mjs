import { defineConfig } from "vitest/config";
import config from "./vite.config.mjs";
export default defineConfig({
  root: config.root,
  resolve: config.resolve,
  test: { environment: "jsdom", include: ["catalog.test.tsx"], pool: "vmThreads", maxWorkers: 1, testTimeout: 30000 },
});

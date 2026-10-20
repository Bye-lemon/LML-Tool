import { defineConfig } from "vite";
import config from "./vite.config.mjs";
export default defineConfig({
  root: config.root,
  resolve: config.resolve,
  test: {
    server: { deps: { inline: [/@headless-tree/, /@base-ui/, /@dnd-kit/, /@floating-ui/] } },
    environment: "jsdom",
    include: ["eval.test.tsx"],
    setupFiles: ["../../tests/setup.ts"],
    pool: "vmThreads",
    maxWorkers: 1,
    testTimeout: 30000,
  },
});

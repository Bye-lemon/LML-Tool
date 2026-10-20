import { defineConfig } from "vite";
import rootConfig from "../../vite.config.js";
export default defineConfig((env) => {
  const config = rootConfig(env);
  return {
    ...config,
    cacheDir: "node_modules/.vite-charts-migration",
    optimizeDeps: {
      entries: [
        "tests/fixtures/chart-workbench-preview.html",
        "tests/fixtures/embedding-multiscale-preview.html",
        "tests/fixtures/agent-trace-preview.html",
        "tests/fixtures/benchmark-preview.html",
        "tests/fixtures/tokei-charts-preview.html",
      ],
    },
    server: { host: "127.0.0.1", port: 1437, strictPort: true, watch: null, hmr: false },
  };
});

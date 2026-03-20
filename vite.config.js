import { defineConfig } from "vite";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.mjs"],
  },
  clearScreen: false,
  define: {
    // @iarna/toml 等 Node 风格库在浏览器中会访问 global，此处用 globalThis 兼容
    global: "globalThis",
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: "dist",
    target: "esnext",
    minify: false,
    sourcemap: true,
  },
});

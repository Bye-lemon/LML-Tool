import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.dirname(fileURLToPath(import.meta.url));
export default defineConfig({
  root,
  plugins: [react(), tailwindcss()],
  resolve: { dedupe: ["react", "react-dom"], alias: { "@": path.resolve(root, "../../src") } },
  server: { host: "127.0.0.1", port: 5220, strictPort: true },
});

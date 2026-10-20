import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.dirname(fileURLToPath(import.meta.url));
export default defineConfig({
  root,
  plugins: [react(), tailwindcss()],
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: [
      { find: "react-dom", replacement: path.resolve(root, "../../node_modules/react-dom") },
      { find: "react", replacement: path.resolve(root, "../../node_modules/react") },
      { find: "@eval/button", replacement: path.join(root, "button.tsx") },
      { find: "@eval/dropdown-menu", replacement: path.join(root, "dropdown-menu.tsx") },
      { find: "@/components/reui", replacement: path.join(root, "components") },
      { find: "@/components/ui/button-group", replacement: path.join(root, "button-group.tsx") },
      { find: "@/app/(create)/components/icon-placeholder", replacement: path.join(root, "icons.tsx") },
      { find: "cn", replacement: path.resolve(root, "../../src/lib/utils.ts") },
      { find: "@", replacement: path.resolve(root, "../../src") },
    ],
  },
  server: { host: "127.0.0.1", port: 5230, strictPort: true, fs: { allow: [path.resolve(root, "../..")] } },
});

// Visual-only fixture. Uses mocked IPC and cannot access or migrate real files.
import { createRoot } from "react-dom/client";
import { mockIPC } from "@tauri-apps/api/mocks";
import StorageSettings from "../../src/pages/settings/StorageSettings";
import "../../src/index.css";
const groups = [
  { id: "models", label: "Tokenizer 缓存", bytes: 57936071, files: 16 },
  { id: "images", label: "生图结果", bytes: 7336697, files: 9 },
  { id: "vectors", label: "NLP 向量数据", bytes: 3469312, files: 1 },
  { id: "other", label: "配置与其他数据", bytes: 111719, files: 8 },
];
const plan = {
  logical_path: "C:\\Users\\Test\\.lml-tool",
  source: "C:\\Users\\Test\\.lml-tool",
  destination: "D:\\lml-tool-data",
  bytes: 68853799,
  file_count: 34,
  files: ["config.toml", "image-gen-history/task-0001/input-0.png"],
  available_bytes: 100000000000,
  revision: "visual-only",
};
mockIPC((command) => {
  if (command === "storage_report")
    return {
      total_bytes: plan.bytes,
      roots: [
        {
          id: "data",
          label: "应用数据",
          path: plan.source,
          physical_path: plan.source,
          bytes: plan.bytes,
          files: 34,
          groups,
          largest: [{ path: "C:\\Users\\Test\\.lml-tool\\tokenizers\\model.json", bytes: 57936071 }],
          warnings: [],
          linked: false,
        },
      ],
      migration: null,
      warnings: [],
    };
  if (command === "preview_image_gen_storage_optimization")
    return {
      path: "gallery.sqlite3",
      database_bytes: 2000000,
      thumbnail_count: 8,
      thumbnail_bytes: 1500000,
      unused_page_bytes: 200000,
      revision: "visual-only",
    };
  if (command === "preview_storage_migration") return plan;
  throw new Error("Visual fixture: no filesystem operations are available");
});
createRoot(document.getElementById("root")!).render(
  <main className="mx-auto max-w-3xl p-4 md:p-8">
    <StorageSettings />
  </main>,
);

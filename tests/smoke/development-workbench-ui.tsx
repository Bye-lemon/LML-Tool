// Isolated browser layout fixture. Not imported by the application or production build.
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HashRouter, Link, Route, Routes } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { PageShell } from "@/components/layout/PageShell";
import DevelopmentWorkbenchPage from "@/pages/toolchains/DevelopmentWorkbenchPage";
import { developmentKeys } from "@/hooks/useDevelopmentWorkbench";
import type { WorkbenchScan, WorkbenchSource } from "@/lib/generated/specta-bindings";
import "@/index.css";

const client = new QueryClient({ defaultOptions: { queries: { enabled: false, staleTime: Infinity, retry: false } } });
const scan = (await fetch("./fixtures/development-workbench-scan.json").then((response) =>
  response.json(),
)) as WorkbenchScan;
client.setQueryData(developmentKeys.scan, scan);
client.setQueryData(developmentKeys.operations, [
  {
    id: "layout-operation",
    tool: "node",
    operation: "upgrade",
    state: "succeeded",
    startedAtMs: Date.now() - 200_000,
    finishedAtMs: Date.now() - 120_000,
    command: "nvm install 22.20.0",
    logs: "installed",
    exitCode: 0,
    verification: "node -v => v22.20.0",
  },
]);
client.setQueryData(developmentKeys.backups, []);
client.setQueryData(
  developmentKeys.customSources,
  Array.from({ length: 12 }, (_, index) => ({
    id: `layout-only-${index}`,
    source: "rustup",
    name: `企业内部镜像 ${index + 1}`,
    value: "https://mirror.corp.example/rust",
    testUrl: null,
    note: "仅用于布局验收",
    revision: 1,
  })),
);
const sources: WorkbenchSource[] = [
  ...["npm", "bun", "pip", "uv"].map((id) => ({
    id,
    label: id,
    ecosystem: ["npm", "bun"].includes(id) ? "javascript" : "python",
    value: "https://mirror.example/",
    origin: "布局测试",
    status: "inferred",
    layers: [],
    testUrl: null,
  })),
  {
    id: "rustup",
    label: "Rust 工具链下载",
    ecosystem: "rust",
    value: "https://static.rust-lang.org",
    origin: "默认地址（布局测试）",
    status: "inferred",
    layers: [],
    testUrl: "https://static.rust-lang.org/dist/channel-rust-stable.toml.sha256",
  },
  {
    id: "cargo",
    label: "Cargo crates.io 索引",
    ecosystem: "rust",
    value: "sparse+https://index.crates.io/",
    origin: "默认地址（布局测试）",
    status: "inferred",
    layers: [],
    testUrl: "https://index.crates.io/config.json",
  },
  {
    id: "go",
    label: "Go 模块代理",
    ecosystem: "go",
    value: "https://proxy.golang.org,direct",
    origin: "默认地址（布局测试）",
    status: "inferred",
    layers: [],
    testUrl: "https://proxy.golang.org",
  },
];
client.setQueryData(developmentKeys.sources(null), sources);
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <TooltipProvider>
      <HashRouter>
        <nav className="flex flex-wrap gap-6 border-b p-4 text-sm">
          <span className="text-muted-foreground">布局验收 · 检测快照，管理操作不可执行</span>
          <Link to="/toolchains?tab=tools">工具</Link>
          <Link to="/toolchains?tab=tools&tool=rustc">工具 · 打开 Rust</Link>
          <Link to="/toolchains?tab=sources&ecosystem=rust">软件源</Link>
          <Link to="/toolchains?tab=sources&ecosystem=rust&source=rustup">软件源 · 打开 Rust 工具链</Link>
        </nav>
        <div className="ml-56">
          <Routes>
            <Route
              path="/toolchains"
              element={
                <PageShell className="lg:p-4">
                  <DevelopmentWorkbenchPage />
                </PageShell>
              }
            />
          </Routes>
        </div>
      </HashRouter>
    </TooltipProvider>
  </QueryClientProvider>,
);

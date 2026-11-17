import { useState } from "react";
import { createRoot } from "react-dom/client";
import DllDependencyGraph from "@/pages/toolchains/DllDependencyGraph";
import { Button } from "@/components/ui/button";
import type { PeDependencyEdge, PeModule } from "@/lib/pe-dependencies";
import "@/index.css";

const module = (id: string, resolution: PeModule["resolution"], missingSymbols: string[] = []): PeModule => ({
  id,
  name: id,
  path: `C:/fixture/${id}`,
  architecture: "x64",
  resolution,
  missingSymbols,
  depth: 1,
  parent: "app.exe",
  parentId: "app.exe",
  imports: [],
  forwardedTo: [],
});
const modules = [
  module("app.exe", "root"),
  module("kernel32.dll", "resolved"),
  module("shared.dll", "resolved-cycle-or-shared"),
  module("missing.dll", "missing"),
  module("symbols.dll", "missing-symbols", ["CreatePlugin"]),
  module("wrong-arch.dll", "architecture-mismatch"),
];
const edge = (sourceId: string, targetId: string, kind: PeDependencyEdge["kind"] = "import"): PeDependencyEdge => ({
  id: `${sourceId}:${targetId}`,
  sourceId,
  targetId,
  library: targetId,
  resolvedAs: null,
  kind,
  resolution: modules.find((item) => item.id === targetId)!.resolution,
  missingSymbols: [],
});
const edges = [
  edge("app.exe", "kernel32.dll"),
  edge("app.exe", "missing.dll"),
  edge("app.exe", "symbols.dll", "delayImport"),
  edge("kernel32.dll", "shared.dll", "forwarder"),
  edge("shared.dll", "kernel32.dll"),
  edge("app.exe", "wrong-arch.dll"),
];
function Preview() {
  const [dark, setDark] = useState(new URLSearchParams(location.search).get("theme") !== "light");
  const [problems, setProblems] = useState(false);
  const [selected, setSelected] = useState<string | null>("app.exe");
  const visibleIds = new Set(
    modules
      .filter(
        (item) =>
          !problems || ["root", "missing", "missing-symbols", "architecture-mismatch"].includes(item.resolution),
      )
      .map((item) => item.id),
  );
  return (
    <div className={dark ? "dark" : ""}>
      <main className="bg-background text-foreground min-h-screen space-y-4 p-6">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-semibold">DLL 依赖关系图</h1>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setProblems(!problems)}>
              {problems ? "显示全部模块" : "仅显示问题模块"}
            </Button>
            <Button variant="outline" onClick={() => setDark(!dark)}>
              切换主题
            </Button>
          </div>
        </div>
        <p>当前模块：{selected ?? "未选择"}</p>
        <div style={{ height: 680 }}>
          <DllDependencyGraph
            modules={modules}
            edges={edges}
            visibleIds={visibleIds}
            selectedId={selected}
            onSelect={setSelected}
          />
        </div>
      </main>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Preview />);

import { useAppShortcut } from "@/hooks/useAppShortcut";
import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- Bounded table result regions are focusable so keyboard users can scroll. */
import { lazy, Suspense, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { useNavigationButtonFocus } from "@/hooks/useNavigationButtonFocus";
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Cpu,
  Download,
  FolderPlus,
  Link2,
  LoaderCircle,
  Network,
  RefreshCw,
  Search,
  TreePine,
  X,
} from "lucide-react";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageShell } from "@/components/layout/PageShell";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import {
  analyzePeDependencies,
  inspectPeImage,
  type PeDependencyEdge,
  type PeDependencyReport,
  type PeImageInfo,
  type PeModule,
  type PeSection,
} from "@/lib/pe-dependencies";

const DllDependencyGraph = lazy(() => import("./DllDependencyGraph"));

const statusLabels: Record<PeModule["resolution"], string> = {
  root: "分析入口",
  resolved: "已解析",
  "resolved-cycle-or-shared": "共享或循环引用",
  missing: "未找到 DLL",
  "api-set-host-missing": "API Set 主机未找到",
  "architecture-mismatch": "架构不匹配",
  "missing-symbols": "缺少导出符号",
  "invalid-pe": "文件不是有效 PE",
};

interface TreeRow {
  module: PeModule;
  edge: PeDependencyEdge | null;
  depth: number;
  relation: "cycle" | "shared" | null;
  hasChildren: boolean;
  expanded: boolean;
}

type AnalysisTab = "dependencies" | "imports" | "exports" | "sections" | "assemblies";
interface ImageTableRow {
  key: string;
  values: string[];
  searchText: string;
}

const imageTableColumns: Record<Exclude<AnalysisTab, "dependencies">, string[]> = {
  imports: ["导入 DLL", "序号", "Hint", "符号", "类型"],
  exports: ["序号", "导出名称", "地址 / 转发目标", "节区判断"],
  sections: ["节区", "RVA", "虚拟大小", "文件偏移 / 原始大小", "类型"],
  assemblies: ["程序集", "版本", "区域性", "公钥 / 令牌", "标志"],
};

const analysisLabels: Record<Exclude<AnalysisTab, "dependencies">, string> = {
  imports: "导入符号",
  exports: "导出表",
  sections: "PE 节区",
  assemblies: "CLR 程序集引用",
};

const searchCopy: Record<AnalysisTab, { label: string; placeholder: string }> = {
  dependencies: { label: "搜索依赖模块", placeholder: "名称、路径、状态或导入符号" },
  imports: { label: "搜索导入符号", placeholder: "DLL、符号名称或序号" },
  exports: { label: "搜索导出项", placeholder: "导出名称、序号或转发目标" },
  sections: { label: "搜索 PE 节区", placeholder: "节区名、RVA、偏移或类型" },
  assemblies: { label: "搜索 CLR 程序集引用", placeholder: "程序集名称、版本或公钥令牌" },
};

function formatHex(value: number) {
  return `0x${value.toString(16).toUpperCase()}`;
}

function sectionTableRows(sections: PeSection[]): ImageTableRow[] {
  return sections.map((section) => ({
    key: `${section.name}-${section.address}`,
    values: [
      section.name,
      formatHex(section.address),
      section.size.toLocaleString(),
      `${formatHex(section.fileOffset)} / ${section.rawSize.toLocaleString()}`,
      section.kind,
    ],
    searchText: JSON.stringify(section).toLocaleLowerCase(),
  }));
}

function PeImageTable({
  tab,
  image,
  moduleName,
  query,
}: {
  tab: Exclude<AnalysisTab, "dependencies">;
  image: PeImageInfo;
  moduleName: string;
  query: string;
}) {
  const { previousRef, nextRef, navigate } = useNavigationButtonFocus();
  const [page, setPage] = useState(0);
  const rows = useMemo<ImageTableRow[]>(() => {
    if (tab === "imports") {
      return image.imports.map((item, index) => {
        const rawSymbol = item.symbol ?? (item.ordinal !== null ? `序号 #${item.ordinal}` : "未知符号");
        const symbol = item.demangledName ? `${rawSymbol} · ${item.demangledName}` : rawSymbol;
        const kind = item.kind === "delayImport" ? "延迟导入" : "普通导入";
        return {
          key: `${item.library}-${item.kind}-${symbol}-${index}`,
          values: [
            item.library,
            item.ordinal === null ? "—" : `#${item.ordinal}`,
            item.hint === null ? "—" : item.hint.toString(),
            symbol,
            kind,
          ],
          searchText: `${item.library} ${item.ordinal ?? ""} ${item.hint ?? ""} ${symbol} ${kind}`.toLocaleLowerCase(),
        };
      });
    }
    if (tab === "exports") {
      return image.exports.map((item) => {
        const rawName = item.name ?? "（仅序号导出）";
        const name = item.demangledName ? `${rawName} · ${item.demangledName}` : rawName;
        const target = item.forwardedTo ?? (item.addressRva === null ? "未知" : `RVA ${formatHex(item.addressRva)}`);
        return {
          key: `${item.ordinal}-${item.name ?? ""}`,
          values: [`#${item.ordinal}`, name, target, item.targetKind],
          searchText: `${item.ordinal} ${name} ${target}`.toLocaleLowerCase(),
        };
      });
    }
    if (tab === "assemblies") {
      return image.assemblyReferences.map((reference, index) => ({
        key: `${reference.name}-${reference.version}-${reference.culture ?? ""}-${index}`,
        values: [
          reference.name,
          reference.version,
          reference.culture ?? "neutral",
          reference.publicKeyOrToken ?? "无",
          `0x${reference.flags.toString(16).toUpperCase()}`,
        ],
        searchText: JSON.stringify(reference).toLocaleLowerCase(),
      }));
    }
    return sectionTableRows(image.sections);
  }, [image.assemblyReferences, image.exports, image.imports, image.sections, tab]);
  const filteredRows = useMemo(
    () => (query ? rows.filter((row) => row.searchText.includes(query)) : rows),
    [query, rows],
  );
  const pageSize = 100;
  const pageCount = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = filteredRows.slice(safePage * pageSize, (safePage + 1) * pageSize);
  const columns = imageTableColumns[tab];

  return (
    <div className="bg-background flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border">
      <div className="text-muted-foreground flex items-center justify-between gap-2 border-b px-3 py-2 text-xs">
        <span role="status" aria-live="polite" aria-atomic="true">
          {query
            ? `匹配 ${filteredRows.length.toLocaleString()} / ${rows.length.toLocaleString()} 条记录`
            : `${rows.length.toLocaleString()} 条记录`}
        </span>
        <span>
          {moduleName} · {image.architecture} · {image.fileKind} · {formatBytes(image.fileSize)}
        </span>
      </div>
      {tab === "assemblies" && image.managedMetadataError && (
        <p role="alert" className="text-destructive border-b px-3 py-2 text-xs">
          CLR 元数据读取失败：{image.managedMetadataError}
        </p>
      )}
      {tab === "assemblies" && (
        <p className="text-muted-foreground border-b px-3 py-2 text-xs">
          {image.managedMetadataVersion
            ? `元数据版本 ${image.managedMetadataVersion} · AssemblyRef 是静态程序集引用，不代表运行时一定加载。`
            : "此托管 PE 没有可显示的程序集版本信息。"}
        </p>
      )}
      <div
        className="focus-windows min-h-0 flex-1 overflow-auto"
        role="region"
        aria-label={`${moduleName} ${analysisLabels[tab]}表格`}
        tabIndex={0}
      >
        <DataGridRecords
          className="w-full border-collapse text-left text-sm"
          aria-label={`${moduleName} ${analysisLabels[tab]}`}
          unwrapped
          records={pageRows.map((row, __gridIndex) => {
            return {
              id: String(row.key),
              cells: [
                ...row.values.map((value, index) => (
                  <td
                    key={`${row.key}-${index}`}
                    className="max-w-[36rem] border-b px-3 py-2 font-mono text-xs break-all"
                  >
                    {value}
                  </td>
                )),
              ],
              renderRow: (__gridCells: DataGridRowContent) => <tr className="hover:bg-muted/40">{__gridCells}</tr>,
            };
          })}
          header={
            <>
              <thead className="bg-muted/60 sticky top-0 z-10">
                <tr>
                  {columns.map((column) => (
                    <th key={column} scope="col" className="border-b px-3 py-2 font-medium">
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
            </>
          }
          afterRows={
            <>
              {!pageRows.length && (
                <tr>
                  <td colSpan={columns.length} className="text-muted-foreground px-4 py-12 text-center text-sm">
                    {tab === "assemblies" && image.isManaged && !image.managedMetadataError
                      ? "此托管模块没有 AssemblyRef 项。"
                      : "没有匹配的记录。"}
                  </td>
                </tr>
              )}
            </>
          }
        />
      </div>
      <div className="flex items-center justify-end gap-2 border-t p-2">
        <Button
          variant="outline"
          size="sm"
          disabled={safePage === 0}
          ref={previousRef}
          onClick={(e) => navigate("previous", e.currentTarget, () => setPage((value) => Math.max(0, value - 1)))}
        >
          <ChevronLeft className="size-4" /> 上一页
        </Button>
        <span className="text-muted-foreground text-xs">
          第 {safePage + 1} / {pageCount} 页
        </span>
        <Button
          variant="outline"
          size="sm"
          disabled={safePage >= pageCount - 1}
          ref={nextRef}
          onClick={(e) =>
            navigate("next", e.currentTarget, () => setPage((value) => Math.min(pageCount - 1, value + 1)))
          }
        >
          下一页 <ChevronRight className="size-4" />
        </Button>
      </div>
    </div>
  );
}

function formatBytes(value: number) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function isProblemResolution(resolution: PeModule["resolution"] | PeDependencyEdge["resolution"]) {
  return ["missing", "api-set-host-missing", "architecture-mismatch", "missing-symbols", "invalid-pe"].includes(
    resolution,
  );
}

function statusStyle(resolution: PeModule["resolution"]) {
  if (resolution === "root") return "border-primary/40 bg-primary/10 text-primary";
  if (resolution === "missing" || resolution === "api-set-host-missing" || resolution === "invalid-pe")
    return "border-destructive/40 bg-destructive/10 text-destructive";
  if (resolution === "architecture-mismatch" || resolution === "missing-symbols")
    return "border-warning/40 bg-warning/10 text-warning";
  if (resolution === "resolved-cycle-or-shared") return "border-border bg-muted text-muted-foreground";
  return "border-border bg-card text-muted-foreground";
}

function moduleMatches(module: PeModule, query: string) {
  return [
    module.name,
    module.path,
    module.architecture,
    module.parent,
    statusLabels[module.resolution],
    ...module.missingSymbols,
    ...module.forwardedTo,
  ]
    .filter(Boolean)
    .join(" ")
    .toLocaleLowerCase()
    .includes(query);
}

function filteredGraphIds(report: PeDependencyReport, query: string, onlyIssues: boolean) {
  if (!query && !onlyIssues) return new Set(report.modules.map((module) => module.id));
  const included = new Set<string>();
  const imageSymbolIndex = [
    ...report.image.imports.map((item) => `${item.library} ${item.symbol ?? `#${item.ordinal ?? ""}`}`),
    ...report.image.exports.map((item) => `${item.name ?? ""} #${item.ordinal} ${item.forwardedTo ?? ""}`),
  ]
    .join(" ")
    .toLocaleLowerCase();
  for (const module of report.modules) {
    const imageSymbolsMatch = module.resolution === "root" && imageSymbolIndex.includes(query);
    if (
      (query && (moduleMatches(module, query) || imageSymbolsMatch)) ||
      (onlyIssues && isProblemResolution(module.resolution))
    ) {
      included.add(module.id);
    }
  }
  for (const edge of report.edges) {
    const edgeMatches =
      query &&
      [edge.library, edge.kind, edge.resolution, ...edge.missingSymbols].join(" ").toLocaleLowerCase().includes(query);
    if (edgeMatches || (onlyIssues && isProblemResolution(edge.resolution))) {
      included.add(edge.sourceId);
      included.add(edge.targetId);
    }
  }
  const parents = new Map<string, string[]>();
  for (const edge of report.edges) parents.set(edge.targetId, [...(parents.get(edge.targetId) ?? []), edge.sourceId]);
  const pending = [...included];
  while (pending.length) {
    const id = pending.pop()!;
    for (const parentId of parents.get(id) ?? []) {
      if (!included.has(parentId)) {
        included.add(parentId);
        pending.push(parentId);
      }
    }
  }
  return included;
}

function dependencyTreeRows(
  root: PeModule | undefined,
  modulesById: Map<string, PeModule>,
  edges: PeDependencyEdge[],
  visibleIds: Set<string>,
  expandedIds: Set<string>,
) {
  if (!root || !visibleIds.has(root.id)) return [] as TreeRow[];
  const outgoing = new Map<string, PeDependencyEdge[]>();
  for (const edge of edges) {
    if (!visibleIds.has(edge.sourceId) || !visibleIds.has(edge.targetId)) continue;
    outgoing.set(edge.sourceId, [...(outgoing.get(edge.sourceId) ?? []), edge]);
  }
  for (const list of outgoing.values()) list.sort((left, right) => left.library.localeCompare(right.library));
  const visited = new Set([root.id]);
  const rows: TreeRow[] = [];
  const visit = (module: PeModule, depth: number, ancestors: Set<string>, edge: PeDependencyEdge | null) => {
    const relation = edge && ancestors.has(module.id) ? "cycle" : edge && visited.has(module.id) ? "shared" : null;
    const children = outgoing.get(module.id) ?? [];
    const expanded = expandedIds.has(module.id);
    const canExpand = children.length > 0 || (module.path !== null && module.imports.length > 0);
    rows.push({ module, edge, depth, relation, hasChildren: canExpand && relation === null, expanded });
    if (relation || !expanded || children.length === 0) return;
    visited.add(module.id);
    const nextAncestors = new Set(ancestors);
    nextAncestors.add(module.id);
    for (const childEdge of children) {
      const child = modulesById.get(childEdge.targetId);
      if (child) visit(child, depth + 1, nextAncestors, childEdge);
    }
  };
  visit(root, 0, new Set(), null);
  return rows;
}

function downloadReport(report: PeDependencyReport, selectedModule?: PeModule, selectedImage?: PeImageInfo | null) {
  const exportReport = {
    ...report,
    selectedModule: selectedModule
      ? { id: selectedModule.id, name: selectedModule.name, path: selectedModule.path, image: selectedImage ?? null }
      : null,
  };
  const blob = new Blob([JSON.stringify(exportReport, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${report.rootPath.split(/[\\/]/).pop() ?? "pe-analysis"}-dependencies.json`;
  anchor.click();
  URL.revokeObjectURL(url);
}

function mergeDependencyExpansion(
  current: PeDependencyReport,
  expanded: PeDependencyReport,
  parentDepth: number,
  parentId: string,
): PeDependencyReport {
  const modulesById = new Map(current.modules.map((module) => [module.id, module]));
  for (const module of expanded.modules) {
    if (module.id === parentId) continue;
    const adjusted = { ...module, depth: parentDepth + module.depth };
    const existing = modulesById.get(module.id);
    if (existing) {
      modulesById.set(module.id, {
        ...existing,
        ...adjusted,
        depth: Math.min(existing.depth, adjusted.depth),
        parent: existing.parent ?? adjusted.parent,
        parentId: existing.parentId ?? adjusted.parentId,
      });
    } else {
      modulesById.set(module.id, adjusted);
    }
  }
  const edgesById = new Map(current.edges.map((edge) => [edge.id, edge]));
  for (const edge of expanded.edges) edgesById.set(edge.id, edge);
  const modules = [...modulesById.values()];
  const missingCount = modules.filter((module) =>
    ["missing", "api-set-host-missing", "invalid-pe"].includes(module.resolution),
  ).length;
  const architectureMismatchCount = modules.filter((module) => module.resolution === "architecture-mismatch").length;
  return {
    ...current,
    modules,
    edges: [...edgesById.values()],
    notes: [...new Set([...current.notes, ...expanded.notes])],
    summary: {
      moduleCount: modules.length,
      resolvedCount: modules.length - missingCount - architectureMismatchCount,
      missingCount,
      architectureMismatchCount,
      unresolvedSymbolCount: modules.reduce((sum, module) => sum + module.missingSymbols.length, 0),
    },
  };
}

export default function DllDependenciesPage() {
  const [path, setPath] = useState("");
  const [searchDirectories, setSearchDirectories] = useState<string[]>([]);
  const [workingDirectory, setWorkingDirectory] = useState("");
  const [report, setReport] = useState<PeDependencyReport | null>(null);
  const [selectedImage, setSelectedImage] = useState<PeImageInfo | null>(null);
  const [fullRecursion, setFullRecursion] = useState(false);
  const [expandingIds, setExpandingIds] = useState<Set<string>>(() => new Set());
  const [analyzedModuleIds, setAnalyzedModuleIds] = useState<Set<string>>(() => new Set());
  const [moduleQuery, setModuleQuery] = useState("");
  const [analysisTab, setAnalysisTab] = useState<AnalysisTab>("dependencies");
  const [view, setView] = useState<"tree" | "graph">("tree");
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const imageRequestId = useRef(0);
  const analysisSessionId = useRef(0);
  const normalizedQuery = moduleQuery.trim().toLocaleLowerCase();
  const visibleIds = useMemo(
    () => (report ? filteredGraphIds(report, normalizedQuery, onlyIssues) : new Set<string>()),
    [normalizedQuery, onlyIssues, report],
  );
  const modulesById = useMemo(() => new Map(report?.modules.map((module) => [module.id, module]) ?? []), [report]);
  const visibleModules = useMemo(
    () => report?.modules.filter((module) => visibleIds.has(module.id)) ?? [],
    [report, visibleIds],
  );
  const root = useMemo(() => report?.modules.find((module) => module.resolution === "root"), [report]);
  const rows = useMemo(
    () => (report ? dependencyTreeRows(root, modulesById, report.edges, visibleIds, expandedIds) : []),
    [expandedIds, modulesById, report, root, visibleIds],
  );
  const selectedModule = visibleModules.find((module) => module.id === selectedId) ?? visibleModules[0];
  const currentTab =
    analysisTab === "assemblies" && selectedImage && !selectedImage.isManaged ? "dependencies" : analysisTab;
  const currentSearchCopy = searchCopy[currentTab];

  const selectModule = (id: string) => {
    setSelectedId(id);
    setError("");
    const module = modulesById.get(id);
    const requestId = ++imageRequestId.current;
    if (!module?.path) {
      setSelectedImage(null);
    } else if (module.resolution === "root" && report) {
      setSelectedImage(report.image);
    } else {
      setSelectedImage(null);
      void inspectPeImage(module.path)
        .then((image) => {
          if (imageRequestId.current === requestId) setSelectedImage(image);
        })
        .catch((cause: unknown) => {
          if (imageRequestId.current === requestId) setError(`无法读取 ${module.name} 的 PE 详情：${String(cause)}`);
        });
    }
    if (!report) return;
    const parents = new Map<string, string[]>();
    for (const edge of report.edges) parents.set(edge.targetId, [...(parents.get(edge.targetId) ?? []), edge.sourceId]);
    const ancestors = new Set<string>();
    const pending = [id];
    while (pending.length) {
      for (const parentId of parents.get(pending.pop()!) ?? []) {
        if (!ancestors.has(parentId)) {
          ancestors.add(parentId);
          pending.push(parentId);
        }
      }
    }
    setExpandedIds((current) => new Set([...current, ...ancestors]));
  };

  const toggleModuleExpansion = (module: PeModule) => {
    const isExpanded = expandedIds.has(module.id);
    setExpandedIds((current) => {
      const next = new Set(current);
      if (next.has(module.id)) next.delete(module.id);
      else next.add(module.id);
      return next;
    });
    if (isExpanded || !module.path || expandingIds.has(module.id) || analyzedModuleIds.has(module.id)) return;
    const currentEdges = report?.edges.filter((edge) => edge.sourceId === module.id) ?? [];
    if (currentEdges.length || !module.imports.length) return;
    const sessionId = analysisSessionId.current;
    setExpandingIds((current) => new Set(current).add(module.id));
    void analyzePeDependencies(module.path, searchDirectories, 1, workingDirectory || undefined)
      .then((expanded) => {
        if (analysisSessionId.current === sessionId) {
          setReport((current) => current && mergeDependencyExpansion(current, expanded, module.depth, module.id));
          setAnalyzedModuleIds((current) => new Set(current).add(module.id));
        }
      })
      .catch((cause: unknown) => {
        if (analysisSessionId.current === sessionId) setError(`展开 ${module.name} 的依赖失败：${String(cause)}`);
      })
      .finally(() => {
        if (analysisSessionId.current !== sessionId) return;
        setExpandingIds((current) => {
          const next = new Set(current);
          next.delete(module.id);
          return next;
        });
      });
  };

  const pickFile = async () => {
    const value = await open({
      multiple: false,
      directory: false,
      title: "选择要分析的 Windows PE 文件",
      filters: [{ name: "Windows PE", extensions: ["exe", "dll", "sys", "ocx", "pyd"] }],
    });
    if (typeof value === "string") {
      analysisSessionId.current += 1;
      imageRequestId.current += 1;
      setPath(value);
      setReport(null);
      setSelectedImage(null);
      setExpandingIds(new Set());
      setAnalyzedModuleIds(new Set());
      setSelectedId(null);
      setModuleQuery("");
      setError("");
    }
  };

  const addDirectories = async () => {
    const values = await open({ directory: true, multiple: true, title: "添加 DLL 搜索目录" });
    const selected = Array.isArray(values) ? values : typeof values === "string" ? [values] : [];
    const next = [...new Set([...searchDirectories, ...selected])];
    if (next.length !== searchDirectories.length) {
      analysisSessionId.current += 1;
      imageRequestId.current += 1;
      setSearchDirectories(next);
      setReport(null);
      setSelectedImage(null);
      setExpandingIds(new Set());
      setAnalyzedModuleIds(new Set());
      setSelectedId(null);
      setModuleQuery("");
      setExpandedIds(new Set());
    }
  };

  const pickWorkingDirectory = async () => {
    const value = await open({ directory: true, multiple: false, title: "选择 DLL 解析工作目录" });
    if (typeof value !== "string" || value === workingDirectory) return;
    analysisSessionId.current += 1;
    imageRequestId.current += 1;
    setWorkingDirectory(value);
    setReport(null);
    setSelectedImage(null);
    setExpandingIds(new Set());
    setAnalyzedModuleIds(new Set());
    setSelectedId(null);
    setModuleQuery("");
    setExpandedIds(new Set());
  };

  const runAnalysis = async () => {
    analysisSessionId.current += 1;
    imageRequestId.current += 1;
    setExpandingIds(new Set());
    setBusy(true);
    setError("");
    try {
      const nextReport = await analyzePeDependencies(
        path,
        searchDirectories,
        fullRecursion ? 32 : 1,
        workingDirectory || undefined,
      );
      setReport(nextReport);
      setSelectedImage(nextReport.image);
      setAnalyzedModuleIds(
        new Set(
          fullRecursion
            ? nextReport.modules.map((module) => module.id)
            : [nextReport.modules.find((module) => module.resolution === "root")?.id ?? ""],
        ),
      );
      setSelectedId(nextReport.modules.find((module) => module.resolution === "root")?.id ?? null);
      setExpandedIds(
        new Set(nextReport.modules.filter((module) => module.resolution === "root").map((module) => module.id)),
      );
    } catch (cause) {
      setReport(null);
      setSelectedImage(null);
      setAnalyzedModuleIds(new Set());
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  };

  useAppShortcut(
    "dll-refresh",
    (event) => {
      event.preventDefault();
      void runAnalysis();
    },
    { enabled: !!path && !busy, allowInputs: true },
  );

  return (
    <PageShell wide className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead
        title="DLL 静态分析"
        help="读取 PE 文件的原生依赖、导入符号、导出函数、节区与 CLR AssemblyRef；按当前 Windows 的 API Set 与选定目录解析原生依赖。不会启动或加载被分析文件；CLR 引用不代表运行时一定加载，动态加载、进程专用搜索标志及应用打包图不在结果范围内。"
        actions={
          report && (
            <div className="flex items-center gap-2">
              <Button variant="outline" disabled={busy} title="重新分析（F5）" onClick={() => void runAnalysis()}>
                <RefreshCw className={`size-4 ${busy ? "animate-spin" : ""}`} />
                重新分析
              </Button>
              <Button variant="outline" onClick={() => downloadReport(report, selectedModule, selectedImage)}>
                <Download className="size-4" />
                导出 JSON
              </Button>
            </div>
          )
        }
      />
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <section className="bg-card/60 rounded-md border p-3" aria-label="分析设置">
          <div className="grid items-start gap-3 xl:grid-cols-[minmax(18rem,0.9fr)_minmax(0,1.6fr)_auto]">
            <FileDropzone
              label={path ? "更换 EXE 或 DLL" : "选择 EXE、DLL 或驱动文件"}
              variant="button"
              accept=".exe,.dll,.sys,.ocx,.pyd"
              onNativePick={() => void pickFile()}
              onFiles={() => setError("请用系统文件选择器授权本地 PE 文件路径。")}
              hint={path || "支持 PE32、PE32+ 的 x86、x64 和 ARM64 文件。"}
            />
            <div className="min-w-0 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-medium">附加 DLL 搜索目录</h2>
                <Button variant="outline" size="sm" onClick={() => void addDirectories()}>
                  <FolderPlus className="size-4" />
                  添加目录
                </Button>
              </div>
              <p className="text-muted-foreground text-xs">
                入口文件目录与 Windows 系统目录会自动加入；这里可补充应用自带 DLL 或私有组件目录。
              </p>
              {searchDirectories.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {searchDirectories.map((directory) => (
                    <span
                      key={directory}
                      className="bg-background flex max-w-full min-w-0 items-center gap-1 rounded border px-2 py-1 text-xs"
                      title={directory}
                    >
                      <span className="min-w-0 truncate">{directory}</span>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-5 shrink-0"
                        aria-label={`移除目录 ${directory}`}
                        onClick={() => {
                          analysisSessionId.current += 1;
                          imageRequestId.current += 1;
                          setSearchDirectories((items) => items.filter((item) => item !== directory));
                          setReport(null);
                          setSelectedImage(null);
                          setExpandingIds(new Set());
                          setAnalyzedModuleIds(new Set());
                          setSelectedId(null);
                          setModuleQuery("");
                          setExpandedIds(new Set());
                        }}
                      >
                        <X className="size-3.5" />
                      </Button>
                    </span>
                  ))}
                </div>
              )}
              <div className="flex min-w-0 flex-wrap items-center gap-2 border-t pt-2">
                <span className="text-muted-foreground shrink-0 text-xs">工作目录</span>
                {workingDirectory ? (
                  <>
                    <span className="min-w-0 flex-1 truncate text-xs" title={workingDirectory}>
                      {workingDirectory}
                    </span>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-6 shrink-0"
                      aria-label="清除工作目录"
                      onClick={() => {
                        analysisSessionId.current += 1;
                        imageRequestId.current += 1;
                        setWorkingDirectory("");
                        setReport(null);
                        setSelectedImage(null);
                        setExpandingIds(new Set());
                        setAnalyzedModuleIds(new Set());
                        setSelectedId(null);
                        setModuleQuery("");
                        setExpandedIds(new Set());
                      }}
                    >
                      <X className="size-4" />
                    </Button>
                  </>
                ) : (
                  <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs">未指定</span>
                )}
                <Button variant="outline" size="sm" onClick={() => void pickWorkingDirectory()}>
                  选择目录
                </Button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3 xl:justify-end">
              <div className="flex items-center gap-2">
                <Switch
                  id="dll-full-recursion"
                  checked={fullRecursion}
                  onCheckedChange={setFullRecursion}
                  disabled={busy}
                />
                <Label htmlFor="dll-full-recursion">全量递归</Label>
              </div>
              <Button disabled={!path || busy} onClick={() => void runAnalysis()}>
                <Network className={`size-4 ${busy ? "animate-pulse" : ""}`} />
                {busy ? "正在分析" : "分析依赖"}
              </Button>
            </div>
          </div>
          <p className="text-muted-foreground mt-2 text-xs">
            默认分析入口文件的直接依赖，展开模块时再补充下一层；开启全量递归会在首次分析时扫描最多 32 层。
          </p>
          {error && (
            <p role="alert" className="text-destructive mt-2 text-sm whitespace-pre-wrap">
              {error}
            </p>
          )}
        </section>

        <section
          className="bg-card/60 flex min-h-0 min-w-0 flex-1 flex-col rounded-md border p-3"
          aria-label="依赖分析结果"
          aria-busy={busy}
        >
          <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
            {busy
              ? "正在分析 PE 文件的静态依赖。"
              : report
                ? `依赖分析完成，共 ${report.summary.moduleCount} 个模块。`
                : ""}
          </p>
          {!report ? (
            <p className="text-muted-foreground p-2 text-sm">选择一个 PE 文件后开始静态分析。</p>
          ) : (
            <>
              <div className="mb-3 grid gap-2 text-sm sm:grid-cols-2 2xl:grid-cols-3">
                <Metric
                  label="当前模块架构"
                  value={selectedImage?.architecture ?? (selectedModule?.path ? "读取中…" : "未解析")}
                />
                <Metric
                  label="当前模块文件大小"
                  value={
                    selectedImage ? formatBytes(selectedImage.fileSize) : selectedModule?.path ? "读取中…" : "未解析"
                  }
                />
                <Metric
                  label="当前模块类型"
                  value={selectedImage?.fileKind ?? (selectedModule?.path ? "读取中…" : "未知")}
                />
                <Metric label="当前模块导入符号" value={selectedImage?.imports.length ?? "—"} />
                <Metric label="当前模块导出项" value={selectedImage?.exports.length ?? "—"} />
                <Metric label="当前模块 PE 节区" value={selectedImage?.sections.length ?? "—"} />
                <Metric
                  label="CLR 程序集引用"
                  value={
                    selectedImage?.isManaged ? selectedImage.assemblyReferences.length : selectedImage ? "非托管" : "—"
                  }
                />
                <Metric
                  label="映像基址 / 入口点 RVA"
                  value={
                    selectedImage
                      ? `${formatHex(selectedImage.imageBase)} / ${formatHex(selectedImage.entryPoint)}`
                      : "—"
                  }
                />
                <Metric label="虚拟映像大小" value={selectedImage ? formatBytes(selectedImage.virtualSize) : "—"} />
                <Metric label="子系统" value={selectedImage?.subsystem ?? "—"} />
                <Metric
                  label="子系统版本 / 校验和"
                  value={
                    selectedImage ? `${selectedImage.subsystemVersion} / ${formatHex(selectedImage.checksum)}` : "—"
                  }
                />
                <Metric label="模块节点" value={report.summary.moduleCount} />
                <Metric label="未找到 / 无效" value={report.summary.missingCount} />
                <Metric
                  label="缺少符号 / 架构不匹配"
                  value={`${report.summary.unresolvedSymbolCount} / ${report.summary.architectureMismatchCount}`}
                />
              </div>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <div className="relative min-w-48 flex-1">
                  <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2" />
                  <Input
                    aria-label={currentSearchCopy.label}
                    placeholder={currentSearchCopy.placeholder}
                    value={moduleQuery}
                    onChange={(event) => setModuleQuery(event.target.value)}
                    className="pl-8"
                  />
                </div>
                <Button
                  variant={onlyIssues ? "secondary" : "outline"}
                  aria-pressed={onlyIssues}
                  className={currentTab === "dependencies" ? "" : "hidden"}
                  onClick={() => setOnlyIssues((value) => !value)}
                >
                  <AlertTriangle className="size-4" />
                  仅看问题
                </Button>
                <div className="flex flex-wrap rounded-md border p-0.5" role="group" aria-label="DLL 分析内容">
                  {(
                    [
                      ["dependencies", "依赖关系"],
                      ["imports", "导入符号"],
                      ["exports", "导出表"],
                      ["sections", "PE 节区"],
                    ] as const
                  ).map(([tab, label]) => (
                    <Button
                      key={tab}
                      variant={currentTab === tab ? "secondary" : "ghost"}
                      size="sm"
                      aria-pressed={currentTab === tab}
                      onClick={() => setAnalysisTab(tab)}
                    >
                      {label}
                    </Button>
                  ))}
                  {selectedImage?.isManaged && (
                    <Button
                      variant={currentTab === "assemblies" ? "secondary" : "ghost"}
                      size="sm"
                      aria-pressed={currentTab === "assemblies"}
                      onClick={() => setAnalysisTab("assemblies")}
                    >
                      CLR 程序集
                    </Button>
                  )}
                </div>
                {currentTab === "dependencies" && (
                  <div className="flex rounded-md border p-0.5" role="group" aria-label="依赖展示方式">
                    <Button
                      variant={view === "tree" ? "secondary" : "ghost"}
                      size="sm"
                      aria-pressed={view === "tree"}
                      onClick={() => setView("tree")}
                    >
                      <TreePine className="size-4" />
                      层次树
                    </Button>
                    <Button
                      variant={view === "graph" ? "secondary" : "ghost"}
                      size="sm"
                      aria-pressed={view === "graph"}
                      onClick={() => setView("graph")}
                    >
                      <Network className="size-4" />
                      关系图
                    </Button>
                  </div>
                )}
                {currentTab === "dependencies" && (
                  <span role="status" aria-live="polite" className="text-muted-foreground w-full text-xs sm:w-auto">
                    显示 {visibleModules.length} / {report.modules.length} 个模块
                  </span>
                )}
              </div>
              {currentTab === "dependencies" ? (
                <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(15rem,0.32fr)]">
                  <div className="bg-background min-h-[28rem] min-w-0 overflow-auto rounded-md border xl:min-h-0">
                    {!visibleModules.length ? (
                      <div className="text-muted-foreground flex h-full min-h-48 items-center justify-center p-6 text-sm">
                        没有匹配的模块或问题。
                      </div>
                    ) : view === "tree" ? (
                      <div role="list" aria-label="DLL 依赖层次列表" className="min-w-max p-2">
                        {rows.map((row) => {
                          const selected = selectedModule?.id === row.module.id;
                          const Icon =
                            row.module.resolution === "root"
                              ? Cpu
                              : isProblemResolution(row.module.resolution)
                                ? AlertTriangle
                                : row.relation
                                  ? Link2
                                  : Check;
                          const relationLabel =
                            row.relation === "cycle" ? "循环引用" : row.relation === "shared" ? "共享节点" : null;
                          return (
                            <div key={`${row.edge?.id ?? row.module.id}-${row.depth}`} role="listitem">
                              <div
                                className={`flex min-h-9 items-center gap-1 rounded-sm pr-2 ${selected ? "bg-accent" : "hover:bg-muted/60"}`}
                                style={{ paddingLeft: `${8 + row.depth * 22}px` }}
                              >
                                {row.hasChildren ? (
                                  <button
                                    type="button"
                                    className="text-muted-foreground hover:text-foreground flex size-6 shrink-0 items-center justify-center rounded-sm"
                                    aria-label={`${row.expanded ? "收起" : "展开"} ${row.module.name}`}
                                    aria-expanded={row.expanded}
                                    onClick={() => toggleModuleExpansion(row.module)}
                                  >
                                    {expandingIds.has(row.module.id) ? (
                                      <LoaderCircle
                                        className="size-4 animate-spin"
                                        aria-label={`正在展开 ${row.module.name}`}
                                      />
                                    ) : row.expanded ? (
                                      <ChevronDown className="size-4" />
                                    ) : (
                                      <ChevronRight className="size-4" />
                                    )}
                                  </button>
                                ) : (
                                  <span className="size-6 shrink-0" aria-hidden="true" />
                                )}
                                <button
                                  type="button"
                                  aria-pressed={selected}
                                  className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left"
                                  onClick={() => selectModule(row.module.id)}
                                >
                                  <Icon
                                    className={`size-4 shrink-0 ${isProblemResolution(row.module.resolution) ? "text-destructive" : "text-muted-foreground"}`}
                                  />
                                  <span
                                    className="max-w-64 truncate text-sm font-medium"
                                    title={row.module.path ?? row.module.name}
                                  >
                                    {row.module.name}
                                  </span>
                                  <span className="sr-only">依赖层级 {row.depth + 1}</span>
                                  {row.edge?.kind !== "import" && row.edge && (
                                    <span className="text-muted-foreground text-[11px]">
                                      {row.edge.kind === "forwarder" ? "转发" : "延迟导入"}
                                    </span>
                                  )}
                                  {row.edge?.resolvedAs &&
                                    row.edge.resolvedAs.toLocaleLowerCase() !==
                                      row.edge.library.toLocaleLowerCase() && (
                                      <span className="text-muted-foreground text-[11px]">→ {row.edge.resolvedAs}</span>
                                    )}
                                  {relationLabel && (
                                    <span className="text-muted-foreground text-[11px]">{relationLabel}</span>
                                  )}
                                  <span
                                    className={`rounded border px-1.5 py-0.5 text-[11px] ${statusStyle(row.module.resolution)}`}
                                  >
                                    {statusLabels[row.module.resolution]}
                                  </span>
                                  {!!row.edge?.missingSymbols.length && (
                                    <span className="text-destructive text-[11px]">
                                      缺少 {row.edge.missingSymbols.length} 个符号
                                    </span>
                                  )}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <Suspense
                        fallback={
                          <div className="flex min-h-72 items-center justify-center">
                            <Spinner label="加载关系图…" />
                          </div>
                        }
                      >
                        <DllDependencyGraph
                          modules={report.modules}
                          edges={report.edges}
                          visibleIds={visibleIds}
                          selectedId={selectedModule?.id ?? null}
                          onSelect={selectModule}
                        />
                      </Suspense>
                    )}
                  </div>
                  <ModuleDetails
                    module={selectedModule}
                    image={selectedImage}
                    modulesById={modulesById}
                    edges={report.edges}
                    onSelect={selectModule}
                  />
                </div>
              ) : selectedImage ? (
                <PeImageTable
                  key={`${currentTab}-${selectedModule?.id ?? "none"}`}
                  tab={currentTab as Exclude<AnalysisTab, "dependencies">}
                  image={selectedImage}
                  moduleName={selectedModule?.name ?? "当前模块"}
                  query={normalizedQuery}
                />
              ) : (
                <div className="text-muted-foreground flex min-h-48 items-center justify-center text-sm">
                  {selectedModule?.path ? (
                    <Spinner label="正在读取所选模块的 PE 表…" />
                  ) : (
                    "模块未解析，当前搜索路径中没有可读取的 PE 文件。"
                  )}
                </div>
              )}
              <details className="text-muted-foreground mt-3 text-xs">
                <summary className="flex cursor-pointer items-center gap-1">
                  <CircleHelp className="size-3.5" />
                  分析范围与说明
                </summary>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  {report.notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              </details>
            </>
          )}
        </section>
      </div>
    </PageShell>
  );
}

function ModuleDetails({
  module,
  image,
  modulesById,
  edges,
  onSelect,
}: {
  module: PeModule | undefined;
  image: PeImageInfo | null;
  modulesById: Map<string, PeModule>;
  edges: PeDependencyEdge[];
  onSelect: (id: string) => void;
}) {
  if (!module)
    return (
      <aside className="bg-card/40 min-w-0 rounded-md border p-3" aria-label="模块详情">
        选择模块以查看诊断详情。
      </aside>
    );
  const dependencies = edges.filter((edge) => edge.sourceId === module.id);
  const dependents = edges.filter((edge) => edge.targetId === module.id);
  return (
    <aside
      className="bg-card/40 min-h-0 min-w-0 overflow-auto rounded-md border p-3 text-sm"
      aria-label={`${module.name} 诊断详情`}
    >
      <h2 className="truncate font-semibold" title={module.name}>
        {module.name}
      </h2>
      <p className={`mt-2 inline-flex rounded border px-2 py-1 text-xs ${statusStyle(module.resolution)}`}>
        {statusLabels[module.resolution]}
      </p>
      <dl className="mt-3 space-y-2 text-xs">
        <div>
          <dt className="text-muted-foreground">架构</dt>
          <dd>{module.architecture ?? "未知"}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">文件路径</dt>
          <dd className="break-all">{module.path ?? "当前搜索目录中未找到此模块。"}</dd>
        </div>
        {module.parent && (
          <div>
            <dt className="text-muted-foreground">首次发现于</dt>
            <dd>{module.parent}</dd>
          </div>
        )}
      </dl>
      {image && (
        <dl className="mt-3 grid grid-cols-2 gap-2 border-y py-3 text-xs">
          <div>
            <dt className="text-muted-foreground">文件大小</dt>
            <dd>{formatBytes(image.fileSize)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">PE 类型</dt>
            <dd>{image.fileKind}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">映像基址</dt>
            <dd className="font-mono">{formatHex(image.imageBase)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">入口点 RVA</dt>
            <dd className="font-mono">{formatHex(image.entryPoint)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">虚拟映像大小</dt>
            <dd>{formatBytes(image.virtualSize)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">子系统</dt>
            <dd>
              {image.subsystem} · {image.subsystemVersion}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">PE 校验和</dt>
            <dd className="font-mono">{formatHex(image.checksum)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">导入 / 导出</dt>
            <dd>
              {image.imports.length} / {image.exports.length}
            </dd>
          </div>
        </dl>
      )}
      {!!module.missingSymbols.length && (
        <div className="mt-3">
          <h3 className="text-destructive flex items-center gap-1 text-xs font-medium">
            <AlertTriangle className="size-3.5" />
            未解析符号 ({module.missingSymbols.length})
          </h3>
          <ul className="bg-destructive/5 mt-1 max-h-32 overflow-auto rounded p-2 font-mono text-[11px]">
            {module.missingSymbols.map((symbol) => (
              <li key={symbol} className="break-all">
                {symbol}
              </li>
            ))}
          </ul>
        </div>
      )}
      {!!module.forwardedTo.length && (
        <div className="mt-3">
          <h3 className="text-xs font-medium">转发导出目标</h3>
          <p className="text-muted-foreground mt-1 text-xs break-all">{module.forwardedTo.join(", ")}</p>
        </div>
      )}
      <RelationList
        title={`依赖 (${dependencies.length})`}
        edges={dependencies}
        modulesById={modulesById}
        onSelect={onSelect}
      />
      <RelationList
        title={`被依赖 (${dependents.length})`}
        edges={dependents}
        modulesById={modulesById}
        reverse
        onSelect={onSelect}
      />
    </aside>
  );
}

function RelationList({
  title,
  edges,
  modulesById,
  reverse = false,
  onSelect,
}: {
  title: string;
  edges: PeDependencyEdge[];
  modulesById: Map<string, PeModule>;
  reverse?: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="mt-3">
      <h3 className="text-xs font-medium">{title}</h3>
      {!edges.length ? (
        <p className="text-muted-foreground mt-1 text-xs">无</p>
      ) : (
        <ul className="mt-1 space-y-1">
          {edges.map((edge) => {
            const id = reverse ? edge.sourceId : edge.targetId;
            const module = modulesById.get(id);
            if (!module) return null;
            return (
              <li key={edge.id}>
                <button
                  type="button"
                  className="hover:bg-muted/70 flex w-full min-w-0 items-center justify-between gap-2 rounded px-1.5 py-1 text-left text-xs"
                  onClick={() => onSelect(id)}
                >
                  <span className="min-w-0 truncate" title={module.path ?? module.name}>
                    {module.name}
                  </span>
                  <span className="text-muted-foreground shrink-0">
                    {edge.kind === "forwarder"
                      ? "转发"
                      : edge.kind === "delayImport"
                        ? "延迟"
                        : edge.resolvedAs && edge.resolvedAs.toLocaleLowerCase() !== edge.library.toLocaleLowerCase()
                          ? `解析为 ${edge.resolvedAs}`
                          : statusLabels[edge.resolution]}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="bg-muted/40 rounded border px-3 py-2">
      <span className="text-muted-foreground">{label}</span>
      <strong className="ml-2">{value}</strong>
    </div>
  );
}

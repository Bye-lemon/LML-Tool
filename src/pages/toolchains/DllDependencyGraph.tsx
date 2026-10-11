import { useEffect, useMemo, useState } from "react";
import ELK from "elkjs/lib/elk-api.js";
import elkWorkerUrl from "elkjs/lib/elk-worker.min.js?url";
import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { AlertTriangle, Check, CircleHelp, Cpu, Link2 } from "lucide-react";
import type { PeDependencyEdge, PeModule } from "@/lib/pe-dependencies";
import { Spinner } from "@/components/ui/spinner";
import "@xyflow/react/dist/style.css";

type ModuleFlowNode = Node<{ module: PeModule }, "module">;
type DependencyFlowEdge = Edge<{ dependency: PeDependencyEdge }>;

const elk = new ELK({ workerUrl: elkWorkerUrl, algorithms: ["layered"] });
const layoutCache = new Map<string, Map<string, { x: number; y: number }>>();

function statusClass(resolution: PeModule["resolution"]) {
  if (resolution === "root") return "border-primary/50 bg-primary/10";
  if (resolution === "missing" || resolution === "api-set-host-missing" || resolution === "invalid-pe")
    return "border-destructive/50 bg-destructive/10";
  if (resolution === "architecture-mismatch" || resolution === "missing-symbols")
    return "border-warning/50 bg-warning/10";
  return "border-border bg-card";
}

function ModuleNode({ data, selected }: NodeProps<ModuleFlowNode>) {
  const module = data.module;
  const issue = ["missing", "api-set-host-missing", "architecture-mismatch", "missing-symbols", "invalid-pe"].includes(
    module.resolution,
  );
  return (
    <div
      className={`max-w-60 min-w-52 rounded-md border px-3 py-2 shadow-sm ${statusClass(module.resolution)} ${selected ? "ring-primary ring-2" : ""}`}
    >
      <div className="flex min-w-0 items-center gap-2">
        {issue ? (
          <AlertTriangle className="text-destructive size-4 shrink-0" />
        ) : module.resolution === "root" ? (
          <Cpu className="text-primary size-4 shrink-0" />
        ) : module.resolution === "resolved-cycle-or-shared" ? (
          <Link2 className="text-muted-foreground size-4 shrink-0" />
        ) : (
          <Check className="text-muted-foreground size-4 shrink-0" />
        )}
        <span className="truncate text-sm font-medium" title={module.name}>
          {module.name}
        </span>
      </div>
      <div className="text-muted-foreground mt-1 flex items-center justify-between gap-2 text-xs">
        <span className="truncate">{module.resolution.replaceAll("-", " ")}</span>
        <span>{module.architecture ?? "未知架构"}</span>
      </div>
      {!!module.missingSymbols.length && (
        <div className="text-destructive mt-1 truncate text-xs" title={module.missingSymbols.join(", ")}>
          缺少 {module.missingSymbols.length} 个符号
        </div>
      )}
    </div>
  );
}

const nodeTypes = { module: ModuleNode };

interface DllDependencyGraphProps {
  modules: PeModule[];
  edges: PeDependencyEdge[];
  visibleIds: Set<string>;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

export default function DllDependencyGraph({
  modules,
  edges,
  visibleIds,
  selectedId,
  onSelect,
}: DllDependencyGraphProps) {
  const [nodes, setNodes] = useState<ModuleFlowNode[]>([]);
  const [flowEdges, setFlowEdges] = useState<DependencyFlowEdge[]>([]);
  const [layoutError, setLayoutError] = useState("");
  const displayedNodes = useMemo(
    () =>
      nodes.filter((node) => visibleIds.has(node.id)).map((node) => ({ ...node, selected: node.id === selectedId })),
    [nodes, selectedId, visibleIds],
  );
  const displayedEdges = useMemo(
    () => flowEdges.filter((edge) => visibleIds.has(edge.source) && visibleIds.has(edge.target)),
    [flowEdges, visibleIds],
  );
  const moduleById = useMemo(() => new Map(modules.map((module) => [module.id, module])), [modules]);
  const layoutInput = useMemo(
    () => ({
      id: "pe-dependency-graph",
      layoutOptions: {
        "elk.algorithm": "layered",
        "elk.direction": "RIGHT",
        "elk.edgeRouting": "POLYLINE",
        "elk.layered.crossingMinimization.strategy": "NONE",
        "elk.layered.thoroughness": "1",
        "elk.layered.spacing.nodeNodeBetweenLayers": "88",
        "elk.spacing.nodeNode": "30",
      },
      children: modules.map((module) => ({
        id: module.id,
        width: 232,
        height: module.missingSymbols.length ? 94 : 76,
      })),
      edges: edges.map((edge) => ({ id: edge.id, sources: [edge.sourceId], targets: [edge.targetId] })),
    }),
    [edges, modules],
  );
  const [previousLayoutInput, setPreviousLayoutInput] = useState(layoutInput);
  if (previousLayoutInput !== layoutInput) {
    setPreviousLayoutInput(layoutInput);
    setNodes([]);
    setFlowEdges([]);
    setLayoutError("");
  }

  useEffect(() => {
    let cancelled = false;
    if (modules.length === 0) {
      return () => {
        cancelled = true;
      };
    }
    const cacheKey = `${modules.map((module) => `${module.id}:${module.missingSymbols.length ? 94 : 76}`).join("|")}#${edges.map((edge) => edge.id).join("|")}`;
    const cachedPositions = layoutCache.get(cacheKey);
    const applyLayout = (positions: Map<string, { x: number; y: number }>) => {
      setNodes(
        modules.map((module) => ({
          id: module.id,
          type: "module",
          data: { module },
          position: positions.get(module.id) ?? { x: 0, y: 0 },
          selected: false,
        })),
      );
      setFlowEdges(
        edges.map((edge) => ({
          id: edge.id,
          source: edge.sourceId,
          target: edge.targetId,
          type: "smoothstep",
          label:
            edge.kind === "forwarder"
              ? `${edge.library}${edge.resolvedAs ? ` → ${edge.resolvedAs}` : ""} · 转发`
              : edge.kind === "delayImport"
                ? `${edge.library}${edge.resolvedAs ? ` → ${edge.resolvedAs}` : ""} · 延迟`
                : edge.resolvedAs && edge.resolvedAs.toLocaleLowerCase() !== edge.library.toLocaleLowerCase()
                  ? `${edge.library} → ${edge.resolvedAs}`
                  : edge.library,
          markerEnd: { type: MarkerType.ArrowClosed },
          style: {
            stroke:
              edge.resolution === "missing" ||
              edge.resolution === "api-set-host-missing" ||
              edge.resolution === "invalid-pe"
                ? "var(--destructive)"
                : edge.resolution === "architecture-mismatch" || edge.resolution === "missing-symbols"
                  ? "var(--warning)"
                  : "var(--border)",
            strokeDasharray: edge.kind === "forwarder" ? "5 4" : undefined,
          },
          labelStyle: { fill: "var(--muted-foreground)", fontSize: 10 },
          labelBgStyle: { fill: "var(--background)", fillOpacity: 0.88 },
          data: { dependency: edge },
        })),
      );
    };
    if (cachedPositions) {
      void Promise.resolve(cachedPositions).then((positions) => {
        if (!cancelled) applyLayout(positions);
      });
      return () => {
        cancelled = true;
      };
    }
    void elk
      .layout(layoutInput)
      .then((layout) => {
        if (cancelled) return;
        const positions = new Map((layout.children ?? []).map((item) => [item.id, { x: item.x ?? 0, y: item.y ?? 0 }]));
        if (layoutCache.size >= 6) layoutCache.delete(layoutCache.keys().next().value!);
        layoutCache.set(cacheKey, positions);
        applyLayout(positions);
      })
      .catch((error: unknown) => {
        if (!cancelled) setLayoutError(error instanceof Error ? error.message : String(error));
      });
    return () => {
      cancelled = true;
    };
  }, [edges, layoutInput, modules]);

  if (layoutError) {
    return (
      <div role="alert" className="text-destructive flex min-h-72 items-center justify-center p-6 text-sm">
        依赖图布局失败：{layoutError}
      </div>
    );
  }
  if (nodes.length === 0) {
    return (
      <div className="text-muted-foreground flex min-h-72 items-center justify-center gap-2 text-sm">
        <Spinner label="正在计算依赖图布局…" />
      </div>
    );
  }
  if (displayedNodes.length === 0) {
    return (
      <div className="text-muted-foreground flex min-h-72 items-center justify-center p-6 text-sm">
        当前筛选没有匹配的模块。
      </div>
    );
  }

  return (
    <div
      className="dll-dependency-graph relative h-full min-h-[28rem] w-full rounded-md"
      style={{ background: "var(--background)" }}
    >
      <ReactFlow
        nodes={displayedNodes}
        edges={displayedEdges}
        nodeTypes={nodeTypes}
        onNodeClick={(_, node) => onSelect(node.id)}
        fitView
        fitViewOptions={{ padding: 0.24 }}
        minZoom={0.08}
        maxZoom={1.6}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable
      >
        <Background
          variant={BackgroundVariant.Dots}
          color="color-mix(in srgb, var(--muted-foreground) 38%, transparent)"
          gap={22}
          size={1}
        />
        <Controls showInteractive={false} />
        <MiniMap
          pannable
          zoomable
          nodeColor={(node) => statusColor(moduleById.get(node.id)?.resolution ?? "resolved")}
          maskColor="color-mix(in srgb, var(--background) 70%, transparent)"
          className="!bg-card !border-border !border"
        />
      </ReactFlow>
      <div className="text-muted-foreground pointer-events-none absolute right-3 bottom-3 flex items-center gap-1 text-xs">
        <CircleHelp className="size-3.5" />
        点击模块查看诊断详情
      </div>
    </div>
  );
}

function statusColor(resolution: PeModule["resolution"]) {
  if (resolution === "root") return "var(--primary)";
  if (resolution === "missing" || resolution === "api-set-host-missing" || resolution === "invalid-pe")
    return "var(--destructive)";
  if (resolution === "architecture-mismatch" || resolution === "missing-symbols") return "var(--warning)";
  return "var(--muted-foreground)";
}

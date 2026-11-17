import { useMemo, useRef, useState } from "react";
import { G6Controls } from "@/components/graphs/G6Controls";
import { useG6Graph } from "@/components/graphs/useG6Graph";
import { g6Palette } from "@/components/graphs/g6-theme";
import { NativeSelect } from "@/components/ui/native-select";
import { Spinner } from "@/components/ui/spinner";
import { dllGraphData, dllLayoutKey } from "@/lib/dll-dependency-graph";
import type { PeDependencyEdge, PeModule } from "@/lib/pe-dependencies";

type Positions = Map<string, { x: number; y: number }>;
const layoutCache = new Map<string, Positions>();
interface Props {
  modules: PeModule[];
  edges: PeDependencyEdge[];
  visibleIds: Set<string>;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

export default function DllDependencyGraph(props: Props) {
  const { modules, edges, visibleIds, selectedId, onSelect } = props;
  const host = useRef<HTMLDivElement>(null);
  const positions = useRef<Positions>(new Map());
  const previousLayout = useRef("");
  const previousVisible = useRef("");
  const layoutKey = useMemo(() => dllLayoutKey(modules, edges), [modules, edges]);
  const [renderedFor, setRenderedFor] = useState<string | null>(null);
  const displayed = modules.filter((module) => visibleIds.has(module.id));
  const runtime = useG6Graph({
    host,
    revision: props,
    onSelect,
    options: () => ({
      padding: [32, 32, 150, 32],
      animation: false,
      zoomRange: [0.08, 1.6],
      node: {
        type: "rect",
        style: {
          radius: 7,
          labelPlacement: "center",
          labelFontSize: 13,
          labelLineHeight: 20,
          labelMaxWidth: 212,
          labelWordWrap: true,
          labelMaxLines: 3,
        },
      },
      edge: { type: "quadratic", style: { endArrow: true } },
      layout: { type: "dagre", rankdir: "LR", ranksep: 132, nodesep: 30 },
      transforms: [{ type: "process-parallel-edges", mode: "bundle", distance: 28 }],
      behaviors: ["drag-canvas", "zoom-canvas"],
      plugins: [
        {
          type: "minimap",
          size: [170, 110],
          position: "left-bottom",
          className: "dll-g6-minimap",
          containerStyle: { background: "var(--card)", border: "1px solid var(--border)", borderRadius: "6px" },
          maskStyle: {
            border: "1px solid var(--primary)",
            background: "color-mix(in srgb, var(--primary) 10%, transparent)",
          },
        },
      ],
    }),
    synchronize: async (graph, element) => {
      if (!modules.length) {
        graph.setData({ nodes: [], edges: [] });
        await graph.draw();
        previousLayout.current = "";
        previousVisible.current = "";
        return;
      }
      const colors = g6Palette(element);
      if (previousLayout.current !== layoutKey) {
        const cached = layoutCache.get(layoutKey);
        if (cached) positions.current = cached;
        else {
          graph.setData(dllGraphData(modules, edges, new Set(modules.map((module) => module.id)), selectedId, colors));
          await graph.render();
          positions.current = new Map(
            graph
              .getNodeData()
              .map((node) => [node.id, { x: Number(node.style?.x ?? 0), y: Number(node.style?.y ?? 0) }]),
          );
          if (layoutCache.size >= 6) layoutCache.delete(layoutCache.keys().next().value!);
          layoutCache.set(layoutKey, positions.current);
        }
        previousLayout.current = layoutKey;
        previousVisible.current = "";
      }
      const data = dllGraphData(modules, edges, visibleIds, selectedId, colors);
      for (const node of data.nodes ?? []) node.style = { ...node.style, ...positions.current.get(node.id) };
      graph.setData(data);
      await graph.draw();
      const visibleKey = JSON.stringify((data.nodes ?? []).map((node) => node.id));
      if (data.nodes?.length && visibleKey !== previousVisible.current) await graph.fitView({ when: "always" }, false);
      previousVisible.current = visibleKey;
      setRenderedFor(layoutKey);
    },
  });
  return (
    <div
      className="dll-dependency-graph bg-background relative flex h-full min-h-[28rem] w-full flex-col rounded-md"
      role="group"
      aria-label="DLL 依赖关系图"
    >
      <div className="flex flex-wrap items-center gap-2 border-b p-2">
        <NativeSelect
          aria-label="定位依赖模块"
          value={selectedId && visibleIds.has(selectedId) ? selectedId : ""}
          onChange={(event) => {
            const id = event.target.value;
            if (!id) return;
            onSelect(id);
            runtime.run((graph) => graph.focusElement(id, false));
          }}
        >
          <option value="">选择模块</option>
          {displayed.map((module) => (
            <option key={module.id} value={module.id}>
              {module.name}
            </option>
          ))}
        </NativeSelect>
        <span className="text-muted-foreground text-xs">点击模块查看诊断详情</span>
      </div>
      <div className="relative min-h-[24rem] flex-1">
        <div ref={host} className="absolute inset-0" />
        {!modules.length || !displayed.length ? (
          <p className="text-muted-foreground absolute inset-0 grid place-items-center text-sm">
            {modules.length ? "当前筛选没有匹配的模块。" : "没有可显示的依赖模块。"}
          </p>
        ) : null}
        {modules.length > 0 && renderedFor !== layoutKey && !runtime.error && (
          <div className="bg-background/80 absolute inset-0 grid place-items-center">
            <Spinner label="正在计算依赖图布局…" />
          </div>
        )}
        {runtime.error && (
          <p role="alert" className="text-destructive bg-card absolute inset-x-3 top-3 p-3 text-sm">
            依赖图加载失败：{runtime.error}
          </p>
        )}
        <G6Controls
          run={runtime.run}
          label="依赖图"
          selectedId={selectedId && visibleIds.has(selectedId) ? selectedId : undefined}
        />
      </div>
    </div>
  );
}

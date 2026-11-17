import { useRef } from "react";
import type { Graph, GraphData } from "@antv/g6";
import { G6Controls } from "@/components/graphs/G6Controls";
import { useG6Graph } from "@/components/graphs/useG6Graph";
import { g6Palette } from "@/components/graphs/g6-theme";
import type { ResourceMapRendererProps } from "@/lib/agent-trace/resource-map";
import { resourceMapRadialPositions } from "@/lib/agent-trace/resource-map";

export default function TraceResourceG6Map(props: ResourceMapRendererProps) {
  const host = useRef<HTMLDivElement>(null);
  const previousTopology = useRef("");
  const previousFocus = useRef<number | null>(null);
  const previousExpansion = useRef<number | null>(null);
  const runtime = useG6Graph({
    host,
    revision: props,
    options: () => ({
      padding: [32, 32, 60, 32],
      animation: false,
      node: {
        type: "rect",
        style: {
          size: [180, 48],
          radius: 7,
          labelPlacement: "center",
          labelFontSize: 13,
          labelMaxWidth: 162,
          labelWordWrap: true,
          labelMaxLines: 2,
        },
      },
      edge: { type: "cubic-horizontal", style: { endArrow: false } },
      combo: {
        type: "rect",
        style: {
          radius: 12,
          padding: [40, 24, 24, 24],
          labelPlacement: "top",
          labelFontSize: 14,
          labelFontWeight: 600,
        },
      },
      layout: {
        type: "combo-combined",
        comboPadding: 32,
        comboSpacing: 48,
        layout: { type: "dagre", rankdir: "LR", ranksep: 48, nodesep: 22 },
      },
      behaviors: ["drag-canvas", "zoom-canvas", "drag-element"],
    }),
    onSelect: (id) => {
      const item = props.items.find(({ branch }) => `node:${branch.id}` === id);
      if (item) props.onChoose(item.branch);
    },
    onExpand: (id) => {
      const item = props.items.find(({ branch }) => `node:${branch.id}` === id);
      if (item?.branch.children.length) props.onExpand(item);
    },
    onInteract: props.onInteract,
    synchronize: async (graph, element) => {
      const { items, calls, counts, currentCounts, selectedId, selectedBranchId, focus, layoutMode, expansionFocus } =
        props;
      const radial = layoutMode === "radial" ? resourceMapRadialPositions(items) : null;
      const colors = g6Palette(element);
      const top = new Map<string, string>();
      for (const item of items)
        top.set(item.branch.id, item.depth === 1 ? item.branch.id : (top.get(item.parentId ?? "") ?? ""));
      const data: GraphData = {
        nodes: items.map(({ branch, depth }) => ({
          id: `node:${branch.id}`,
          combo: !radial && top.get(branch.id) ? `combo:${top.get(branch.id)}` : undefined,
          style: {
            ...(radial ? radial[branch.id] : {}),
            labelText: `${branch.label}\n${counts.get(branch.id) ?? 0} 条关联`,
            labelFill: colors.text,
            fill: colors.fill,
            stroke:
              branch.resource?.id === selectedId ||
              branch.id === selectedBranchId ||
              (currentCounts.get(branch.id) ?? 0) > 0
                ? colors.active
                : colors.line,
            lineWidth: branch.resource?.id === selectedId || branch.id === selectedBranchId ? 3 : 1,
            opacity: depth === 0 ? 0.8 : 1,
          },
        })),
        combos: (radial ? [] : items)
          .filter((item) => item.depth === 1)
          .map(({ branch }) => ({
            id: `combo:${branch.id}`,
            style: {
              labelText: branch.label,
              labelFill: colors.text,
              fill: colors.fill,
              fillOpacity: 0.35,
              stroke: colors.line,
            },
          })),
        edges: [
          ...items
            .filter((item) => item.parentId)
            .map((item) => ({
              id: `tree:${item.branch.id}`,
              source: `node:${item.parentId!}`,
              target: `node:${item.branch.id}`,
              style: { stroke: colors.muted, opacity: 0.35 },
            })),
          ...calls.map((edge) => ({
            ...edge,
            source: `node:${edge.source}`,
            target: `node:${edge.target}`,
            style: { stroke: colors.active, lineDash: [5, 5], lineWidth: 2 },
          })),
        ],
      };
      const topology = JSON.stringify([layoutMode, items.map(({ branch, parentId }) => [branch.id, parentId])]);
      const changed = topology !== previousTopology.current;
      // Preserve dragged positions and avoid running layout for replay-only updates.
      if (!changed) {
        const current = new Map(graph.getNodeData().map((node) => [node.id, node.style]));
        data.nodes?.forEach((node) => {
          const position = current.get(node.id);
          if (position) node.style = { ...node.style, x: position.x, y: position.y };
        });
      }
      graph.setData(data);
      if (changed) {
        if (radial) await graph.draw();
        else await graph.render();
        if (!previousTopology.current) await graph.fitView({ when: "always" }, false);
        previousTopology.current = topology;
      } else await graph.draw();
      if (expansionFocus && previousExpansion.current !== expansionFocus.nonce) {
        const ids = items
          .filter((item) => item.branch.id === expansionFocus.branchId || item.parentId === expansionFocus.branchId)
          .map((item) => `node:${item.branch.id}`);
        if (ids.length) {
          const positions = ids.map((id) => graph.getElementPosition(id));
          const width = Math.max(...positions.map((p) => p[0])) - Math.min(...positions.map((p) => p[0])) + 240;
          const height = Math.max(...positions.map((p) => p[1])) - Math.min(...positions.map((p) => p[1])) + 130;
          const [canvasWidth, canvasHeight] = graph.getSize();
          await graph.zoomTo(Math.min(1.1, (canvasWidth - 48) / width, (canvasHeight - 48) / height), false);
          await graph.focusElement(ids, false);
          previousExpansion.current = expansionFocus.nonce;
        }
      }
      if (focus && previousFocus.current !== focus.nonce) {
        const target = items.find(({ branch }) => branch.resource?.id === focus.resourceId);
        if (target) {
          await graph.focusElement(`node:${target.branch.id}`, false);
          previousFocus.current = focus.nonce;
        }
      }
    },
  });
  function action(run: (graph: Graph) => Promise<void>) {
    props.onInteract();
    runtime.run(run);
  }
  const selected = props.items.find(({ branch }) => branch.resource?.id === props.selectedId);
  return (
    <div className="resource-map-engine" role="group" aria-label="资源地图">
      <div ref={host} className="resource-map-g6-host" />
      {!runtime.ready && !runtime.error && (
        <p role="status" className="resource-map-loading">
          正在加载资源地图…
        </p>
      )}
      {runtime.error && (
        <p role="alert" className="resource-map-error">
          资源地图加载失败：{runtime.error}
        </p>
      )}
      <G6Controls label="资源地图" selectedId={selected ? `node:${selected.branch.id}` : undefined} run={action} />
    </div>
  );
}

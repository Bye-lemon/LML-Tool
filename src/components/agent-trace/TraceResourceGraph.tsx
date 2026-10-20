import { useEffect, useMemo, useRef, useState } from "react";
import {
  Controls,
  ViewportPortal,
  Handle,
  MiniMap,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  BaseEdge,
  type EdgeProps,
  useReactFlow,
  type Edge,
  type Node,
  type NodeChange,
  type NodeProps,
  type XYPosition,
} from "@xyflow/react";
import { Crosshair, Minus, Plus, RotateCcw, Maximize2 } from "lucide-react";
import {
  resourceGraphLayout,
  resourceGraphFrame,
  resourceCurve,
  resourceCallRelations,
  RESOURCE_GRAPH_LIMIT,
  type ResourceGraphItem,
} from "@/lib/agent-trace/resource-graph";
import type { TraceResource } from "@/lib/generated/ipc-types";
import type { ResourceBranch } from "@/lib/agent-trace/resources";
import { Button } from "@/components/ui/button";
import { count } from "@/lib/agent-trace/metrics";
import "@xyflow/react/dist/style.css";

const colors: Record<string, string> = {
  file: "var(--chart-2)",
  tool: "var(--chart-1)",
  mcp: "var(--chart-5)",
  command: "var(--chart-4)",
  web: "var(--chart-3)",
  agent: "var(--chart-3)",
  skill: "var(--chart-4)",
  root: "var(--primary)",
};
type ResourceNode = Node<
  {
    item: ResourceGraphItem;
    calls: number;
    current: boolean;
    active: boolean;
    choose: (branch: ResourceBranch) => void;
    expand: (item: ResourceGraphItem) => void;
  },
  "resource"
>;

function ResourceNodeView({ data }: NodeProps<ResourceNode>) {
  const { item, calls, current, active } = data;
  const { branch, depth, angle } = item;
  const root = depth === 0;
  const left = Math.cos((angle * Math.PI) / 180) < -0.01;
  const rotation = left ? angle + 180 : angle;
  const allShown = item.children.length >= branch.children.length;
  const handleStyle = {
    left: "50%",
    top: "50%",
    width: 1,
    height: 1,
    opacity: 0,
    pointerEvents: "none" as const,
    transform: "translate(-50%, -50%)",
  };
  return (
    <>
      <Handle id="in" type="target" position={Position.Left} style={handleStyle} isConnectable={false} />
      <Handle id="out" type="source" position={Position.Right} style={handleStyle} isConnectable={false} />
      <button
        type="button"
        className={root ? "trace-resource-hub" : "trace-resource-point"}
        aria-label={`${root ? "当前层级" : ""}${branch.label}，${calls} 条关联${root ? "" : branch.children.length ? "，展开" : "，查看调用"}`}
        aria-pressed={active}
        title={branch.resource?.label ?? branch.label}
        onClick={() => data.choose(branch)}
      >
        {root ? (
          <>
            <span className="max-w-20 truncate">{branch.label}</span>
            <span className="text-muted-foreground text-xs">{count(calls)} 条关联</span>
          </>
        ) : (
          <>
            <span
              className="trace-resource-dot"
              style={{
                background: colors[branch.kind],
                borderColor: active ? "var(--foreground)" : current ? "var(--primary)" : "var(--card)",
                width: active || current ? 15 : branch.children.length ? 13 : 10,
                height: active || current ? 15 : branch.children.length ? 13 : 10,
                opacity: calls ? 1 : 0.6,
              }}
            />
            <span
              className="trace-resource-label"
              style={{
                transform: `rotate(${rotation}deg)`,
                transformOrigin: left ? "right center" : "left center",
                ...(left ? { right: 30, textAlign: "right" as const } : { left: 30 }),
              }}
            >
              {branch.label.length > 23 ? `${branch.label.slice(0, 22)}…` : branch.label}
              {branch.children.length ? ` (${branch.children.length})` : ""}
            </span>
          </>
        )}
      </button>
      {!root && branch.children.length > 0 && (
        <button
          type="button"
          className="trace-resource-expand nodrag nopan"
          aria-label={`${allShown ? "收起" : "原位展开"}${branch.label}`}
          title={allShown ? "收起分支" : `继续显示子项（已显示 ${item.children.length} / ${branch.children.length}）`}
          onClick={(event) => {
            event.stopPropagation();
            data.expand(item);
          }}
        >
          {allShown ? <Minus className="size-3" /> : <Plus className="size-3" />}
        </button>
      )}
    </>
  );
}
function ResourceEdge({ id, sourceX, sourceY, targetX, targetY, style, data }: EdgeProps) {
  return (
    <BaseEdge
      id={id}
      path={resourceCurve({ x: sourceX, y: sourceY }, { x: targetX, y: targetY }, data?.network === true)}
      style={style}
    />
  );
}
const edgeTypes = { resource: ResourceEdge };
const nodeTypes = { resource: ResourceNodeView };
const fitOptions = { padding: 0.04 };

interface Props {
  branch: ResourceBranch;
  resources: TraceResource[];
  liveResources: TraceResource[];
  page: number;
  counts: Map<string, number>;
  currentCounts: Map<string, number>;
  selectedId: string | null;
  focus: { resourceId: string; nonce: number } | null;
  following: boolean;
  onFollowing: (value: boolean) => void;
  onChoose: (branch: ResourceBranch) => void;
  onPause: () => void;
}

export function TraceResourceGraph(props: Props) {
  return (
    <ReactFlowProvider>
      <ResourceFlow {...props} />
    </ReactFlowProvider>
  );
}

function ResourceFlow({
  branch,
  resources,
  liveResources,
  page,
  counts,
  currentCounts,
  selectedId,
  focus,
  following,
  onFollowing,
  onChoose,
  onPause,
}: Props) {
  const [expanded, setExpanded] = useState<Record<string, number>>({});
  const [positions, setPositions] = useState<Record<string, XYPosition>>({});
  const [fitRequest, setFitRequest] = useState(0);
  const initialViewportSet = useRef(false);
  const layout = useMemo(() => resourceGraphLayout(branch, page, expanded), [branch, page, expanded]);
  const ringFrame = useMemo(() => resourceGraphFrame(layout.items, positions), [layout, positions]);
  const ringRadius = Math.max(0, ...layout.items.map((item) => Math.hypot(item.x, item.y)));
  const handledFocus = useRef<number | null>(null);
  const flow = useReactFlow<ResourceNode>();
  const initialized = flow.viewportInitialized;
  const [showRelations, setShowRelations] = useState(false);
  const relations = useMemo(() => resourceCallRelations(resources), [resources]);
  function expand(item: ResourceGraphItem) {
    onPause();
    onFollowing(false);
    setExpanded((previous) => ({
      ...previous,
      [item.branch.id]: item.children.length >= item.branch.children.length ? 0 : item.children.length + 12,
    }));
    setFitRequest((value) => value + 1);
  }
  const nodes: ResourceNode[] = layout.items.map((item) => {
    const size = item.depth === 0 ? 100 : 28;
    return {
      id: item.branch.id,
      type: "resource",
      width: size,
      height: size,
      position: positions[item.branch.id] ?? { x: item.x - size / 2, y: item.y - size / 2 },
      selected: !!selectedId && item.branch.resource?.id === selectedId,
      draggable: item.depth > 0,
      data: {
        item,
        calls: counts.get(item.branch.id) ?? 0,
        current: (currentCounts.get(item.branch.id) ?? 0) > 0,
        active: !!selectedId && item.branch.resource?.id === selectedId,
        choose: onChoose,
        expand,
      },
    };
  });
  const edges: Edge[] = layout.items
    .filter((item) => item.parentId != null)
    .map((item) => ({
      id: `group:${item.branch.id}`,
      source: item.parentId!,
      target: item.branch.id,
      sourceHandle: "out",
      targetHandle: "in",
      type: "resource",
      selectable: false,
      style: {
        stroke: colors[item.branch.kind],
        strokeWidth: (currentCounts.get(item.branch.id) ?? 0) > 0 ? 2.5 : 1.5,
        opacity:
          (currentCounts.get(item.branch.id) ?? 0) > 0 ? 0.95 : (counts.get(item.branch.id) ?? 0) > 0 ? 0.45 : 0.1,
      },
    }));
  const visible = new Map(
    layout.items.filter((item) => item.branch.resource).map((item) => [item.branch.resource!.id, item.branch.id]),
  );
  const live = new Map(
    liveResources.map((resource) => [resource.id, new Set(resource.touches.map((touch) => touch.line))]),
  );
  const visibleRelations = relations.filter((link) => visible.has(link.source) && visible.has(link.target));
  const displayedRelations = visibleRelations.filter(
    (link) => showRelations || selectedId === link.source || selectedId === link.target,
  );
  for (const link of displayedRelations.slice(0, 120)) {
    const calls = link.lines.filter((line) => live.get(link.target)?.has(line)).length;
    if (!calls) continue;
    const highlighted = selectedId === link.source || selectedId === link.target;
    edges.push({
      id: JSON.stringify([link.source, link.target]),
      source: visible.get(link.source)!,
      target: visible.get(link.target)!,
      sourceHandle: "out",
      targetHandle: "in",
      type: "resource",
      data: { network: true },
      selectable: false,
      ariaLabel: `同一工具调用关联：${calls} 次`,
      style: {
        stroke: "var(--chart-3)",
        strokeDasharray: "3 5",
        strokeWidth: highlighted ? 1.8 : 1,
        opacity: highlighted ? 0.8 : selectedId ? 0.07 : 0.22,
      },
    });
  }
  function move(changes: NodeChange<ResourceNode>[]) {
    const moves = changes.filter((change) => change.type === "position" && change.position != null);
    if (!moves.length) return;
    setPositions((previous) => {
      const next = { ...previous };
      for (const change of moves) if (change.type === "position" && change.position) next[change.id] = change.position;
      return next;
    });
  }
  useEffect(() => {
    if (!initialized || initialViewportSet.current) return;
    const frame = requestAnimationFrame(() => {
      initialViewportSet.current = true;
      if (!focus) void flow.fitBounds(ringFrame, { ...fitOptions, duration: 0 });
    });
    return () => cancelAnimationFrame(frame);
  }, [flow, initialized, focus, ringFrame]);
  const handledFit = useRef(0);
  useEffect(() => {
    if (!initialized || !flow.viewportInitialized || !focus || handledFocus.current === focus.nonce) return;
    const target = layout.items.find((item) => item.branch.resource?.id === focus.resourceId);
    if (!target) return;
    const frame = requestAnimationFrame(() => {
      handledFocus.current = focus.nonce;
      const node = flow.getNode(target.branch.id);
      if (node) void flow.setCenter(node.position.x + 14, node.position.y + 14, { zoom: 1.2, duration: 0 });
    });
    return () => cancelAnimationFrame(frame);
  }, [flow, initialized, focus, layout]);
  useEffect(() => {
    if (!initialized || !fitRequest || handledFit.current === fitRequest) return;
    const frame = requestAnimationFrame(() => {
      handledFit.current = fitRequest;
      void flow.fitBounds(ringFrame, {
        ...fitOptions,
        duration: 0,
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [flow, initialized, ringFrame, fitRequest]);
  const selectedNode = layout.items.find((item) => selectedId != null && item.branch.resource?.id === selectedId);
  return (
    <div className="trace-resource-canvas" role="group" aria-label="资源关系径向地图">
      <ReactFlow<ResourceNode>
        className="trace-resource-flow"
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={move}
        onNodeDragStart={() => {
          onPause();
          onFollowing(false);
        }}
        onMoveStart={(event) => {
          if (event) onFollowing(false);
        }}
        nodesConnectable={false}
        edgesReconnectable={false}
        edgesFocusable={false}
        deleteKeyCode={null}
        minZoom={0.15}
        maxZoom={3}
        fitView={false}
        fitViewOptions={fitOptions}
        preventScrolling
        zoomOnDoubleClick={false}
        autoPanOnNodeFocus
        ariaLabelConfig={{
          "controls.ariaLabel": "资源地图视图控制",
          "controls.zoomIn.ariaLabel": "放大资源地图",
          "controls.zoomOut.ariaLabel": "缩小资源地图",
          "controls.fitView.ariaLabel": "适应全部资源",
          "minimap.ariaLabel": "资源地图缩略图",
          "node.a11yDescription.default": "使用 Tab 访问资源操作。拖动节点只调整显示位置。",
        }}
      >
        <Panel position="bottom-center">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              onPause();
              onFollowing(false);
              setPositions({});
              setFitRequest((value) => value + 1);
            }}
          >
            <RotateCcw className="size-3.5" />
            恢复环形布局
          </Button>
        </Panel>
        <Controls showInteractive={false} showFitView={false}>
          <button
            type="button"
            className="react-flow__controls-button"
            aria-label="适应全部资源"
            title="适应全部资源"
            onClick={() => {
              onFollowing(false);
              void flow.fitBounds(ringFrame, { ...fitOptions, duration: 0 });
            }}
          >
            <Maximize2 />
          </button>
        </Controls>
        <ViewportPortal>
          <svg
            aria-hidden="true"
            className="trace-resource-rings"
            width={ringRadius * 2}
            height={ringRadius * 2}
            style={{ left: -ringRadius, top: -ringRadius }}
          >
            {[0.5, 1].map((scale) => (
              <circle
                key={scale}
                cx={ringRadius}
                cy={ringRadius}
                r={ringRadius * scale}
                fill="none"
                stroke="var(--muted-foreground)"
                strokeWidth={1}
                strokeDasharray="3 9"
              />
            ))}
          </svg>
        </ViewportPortal>
        <MiniMap<ResourceNode>
          pannable
          zoomable
          nodeColor={(node) => colors[node.data.item.branch.kind] ?? "var(--primary)"}
          maskColor="color-mix(in srgb, var(--background) 75%, transparent)"
        />
        <Panel position="top-right" className="trace-resource-actions flex flex-wrap items-center justify-end gap-1">
          <Button
            size="sm"
            variant={showRelations ? "secondary" : "outline"}
            aria-pressed={showRelations}
            onClick={() => setShowRelations((value) => !value)}
          >
            全部调用关联
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!selectedNode}
            onClick={() => {
              if (selectedNode) {
                onFollowing(false);
                const node = flow.getNode(selectedNode.branch.id);
                if (node)
                  void flow.setCenter(
                    node.position.x + (node.width ?? 28) / 2,
                    node.position.y + (node.height ?? 28) / 2,
                    { zoom: 1.2, duration: 0 },
                  );
              }
            }}
          >
            <Crosshair className="size-3.5" />
            定位选中资源
          </Button>
          <Button
            size="sm"
            variant={following ? "secondary" : "outline"}
            aria-pressed={following}
            onClick={() => onFollowing(!following)}
          >
            跟随当前事件
          </Button>
        </Panel>
        <Panel position="top-left" className="trace-resource-legend pointer-events-none space-y-2">
          <div className="text-muted-foreground bg-card/90 flex gap-3 rounded-md border px-2 py-1 text-xs">
            <span>实线 · 目录与分组</span>
            {(showRelations || selectedId != null) && <span>虚线 · 同一调用</span>}
          </div>
          {layout.limited && (
            <p role="status" className="bg-card text-warning max-w-64 rounded-md border p-2 text-xs">
              地图最多显示 {RESOURCE_GRAPH_LIMIT} 个节点；可进入分组查看其余资源。
            </p>
          )}
          {displayedRelations.length > 120 && (
            <p role="status" className="bg-card text-warning max-w-64 rounded-md border p-2 text-xs">
              当前画布只显示前 120 组调用关联；可进入分组缩小范围。
            </p>
          )}
        </Panel>
      </ReactFlow>
    </div>
  );
}

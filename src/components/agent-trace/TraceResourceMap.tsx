import { lazy, Suspense, useMemo, useState } from "react";
import { ChevronRight, Minus, Plus, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { FadeIn } from "@/components/layout/motion";
import type { TraceResource } from "@/lib/generated/ipc-types";
import type { ResourceBranch } from "@/lib/agent-trace/resources";
import {
  projectResourceMap,
  mapCallEdges,
  RESOURCE_MAP_BATCH,
  RESOURCE_MAP_LIMIT,
  type MapItem,
} from "@/lib/agent-trace/resource-map";
const TraceResourceG6Map = lazy(() => import("./TraceResourceG6Map"));

interface Props {
  layoutMode: "structured" | "radial";
  onLayoutModeChange: (mode: "structured" | "radial") => void;
  branch: ResourceBranch;
  resources: TraceResource[];
  liveResources: TraceResource[];
  counts: Map<string, number>;
  currentCounts: Map<string, number>;
  selectedId: string | null;
  focus: { resourceId: string; nonce: number } | null;
  following: boolean;
  onFollowing: (value: boolean) => void;
  onChoose: (branch: ResourceBranch) => void;
  onPause: () => void;
}

export function TraceResourceMap(props: Props) {
  const [expanded, setExpanded] = useState<Record<string, number>>({});
  const [groupId, setGroupId] = useState<string | null>(null);
  const [allCalls, setAllCalls] = useState(false);
  const [reset, setReset] = useState(0);
  const [expansionFocus, setExpansionFocus] = useState<{ branchId: string; nonce: number } | null>(null);
  const [seenFocus, setSeenFocus] = useState<number | null>(null);
  const [revealedId, setRevealedId] = useState<string | null>(null);
  if (props.focus && props.focus.nonce !== seenFocus) {
    setSeenFocus(props.focus.nonce);
    setRevealedId(props.focus.resourceId);
  }
  const projection = useMemo(
    () => projectResourceMap(props.branch, expanded, revealedId),
    [props.branch, expanded, revealedId],
  );
  const relations = useMemo(
    () => mapCallEdges(projection.items, props.resources, props.liveResources, props.selectedId, allCalls),
    [projection, props.resources, props.liveResources, props.selectedId, allCalls],
  );
  const group = projection.items.find((item) => item.branch.id === groupId);
  function interact() {
    props.onPause();
    props.onFollowing(false);
  }
  function expand(item: MapItem) {
    interact();
    setRevealedId(null);
    setGroupId(item.branch.id);
    if (!item.shown) setExpansionFocus((previous) => ({ branchId: item.branch.id, nonce: (previous?.nonce ?? 0) + 1 }));
    setExpanded((previous) => ({ ...previous, [item.branch.id]: item.shown ? 0 : RESOURCE_MAP_BATCH }));
  }
  const rendererProps = {
    layoutMode: props.layoutMode,
    expansionFocus,
    items: projection.items,
    calls: relations.edges,
    counts: props.counts,
    currentCounts: props.currentCounts,
    selectedId: props.selectedId,
    selectedBranchId: groupId,
    focus: props.focus,
    onChoose: (branch: ResourceBranch) => {
      interact();
      setGroupId(branch.id);
      if (branch.resource) props.onChoose(branch);
    },
    onExpand: expand,
    onInteract: interact,
  };
  return (
    <div className="resource-map-workspace">
      <div className="resource-map-toolbar">
        <NativeSelect
          aria-label="选择地图节点"
          className="max-w-64"
          value={groupId ?? ""}
          onChange={(event) => {
            const item = projection.items.find(({ branch }) => branch.id === event.target.value);
            if (item) {
              rendererProps.onChoose(item.branch);
              setExpansionFocus((previous) => ({ branchId: item.branch.id, nonce: (previous?.nonce ?? 0) + 1 }));
            }
          }}
        >
          <option value="">选择资源或分组</option>
          {projection.items.map(({ branch }) => (
            <option key={branch.id} value={branch.id}>
              {branch.resource?.label ?? branch.label}
            </option>
          ))}
        </NativeSelect>
        <div role="group" aria-label="资源地图布局" className="flex gap-1">
          <Button
            size="sm"
            variant={props.layoutMode === "structured" ? "secondary" : "ghost"}
            aria-pressed={props.layoutMode === "structured"}
            onClick={() => props.onLayoutModeChange("structured")}
          >
            分组
          </Button>
          <Button
            size="sm"
            variant={props.layoutMode === "radial" ? "secondary" : "ghost"}
            aria-pressed={props.layoutMode === "radial"}
            onClick={() => props.onLayoutModeChange("radial")}
          >
            径向图
          </Button>
        </div>
        <div className="flex flex-wrap gap-1">
          <Button
            size="sm"
            variant={allCalls ? "secondary" : "ghost"}
            aria-pressed={allCalls}
            onClick={() => setAllCalls(!allCalls)}
          >
            全部调用关联
          </Button>
          <Button
            size="sm"
            variant={props.following ? "secondary" : "ghost"}
            aria-pressed={props.following}
            onClick={() => props.onFollowing(!props.following)}
          >
            跟随当前事件
          </Button>
          <Button
            size="icon"
            variant="ghost"
            aria-label="恢复地图布局"
            onClick={() => {
              interact();
              setExpanded({});
              setExpansionFocus(null);
              setRevealedId(null);
              setGroupId(null);
              setReset((value) => value + 1);
            }}
          >
            <RotateCcw className="size-4" />
          </Button>
        </div>
      </div>
      <FadeIn key={reset}>
        <Suspense
          fallback={
            <p role="status" className="p-4">
              正在加载资源地图…
            </p>
          }
        >
          <TraceResourceG6Map key={props.layoutMode} {...rendererProps} />
        </Suspense>
      </FadeIn>
      <div className="resource-map-context" aria-live="polite">
        {group?.branch.children.length ? (
          <>
            <span className="min-w-0 truncate" title={group.branch.label}>
              {group.branch.label} · {group.shown} / {group.branch.children.length} 个子项
            </span>
            <Button size="sm" variant="ghost" onClick={() => expand(group)}>
              {group.shown ? <Minus className="size-3.5" /> : <Plus className="size-3.5" />}
              {group.shown ? "收起" : "展开"}
            </Button>
            {group.shown > 0 && group.shown < group.branch.children.length && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  interact();
                  setExpanded((previous) => ({ ...previous, [group.branch.id]: group.shown + RESOURCE_MAP_BATCH }));
                  setExpansionFocus((previous) => ({ branchId: group.branch.id, nonce: (previous?.nonce ?? 0) + 1 }));
                }}
              >
                显示更多
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => props.onChoose(group.branch)}>
              进入此分组
              <ChevronRight className="size-3.5" />
            </Button>
          </>
        ) : (
          <span>单击查看资源 · 双击展开分组 · 实线为归属，虚线为同一调用</span>
        )}
        <span className="ml-auto shrink-0">{projection.items.length} 个节点</span>
      </div>
      {projection.limited && (
        <p role="status" className="text-warning px-3 pb-2 text-sm">
          当前显示上限为 {RESOURCE_MAP_LIMIT} 个节点；可收起分组或进入分组查看。
        </p>
      )}
      {relations.limited && (
        <p role="status" className="text-warning px-3 pb-2 text-sm">
          当前仅显示前 120 组调用关联；可选择资源缩小范围。
        </p>
      )}
    </div>
  );
}

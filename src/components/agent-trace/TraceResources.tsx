import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUp, Crosshair, FileSearch, RotateCcw, Search } from "lucide-react";
import type { TraceAnalysis, TraceResource } from "@/lib/generated/ipc-types";
import { traceApi } from "@/lib/agent-trace/api";
import {
  findResourceBranch,
  resourceKinds,
  resourceOperations,
  resourceTree,
  resourceBranchCounts,
  type ResourceBranch,
} from "@/lib/agent-trace/resources";
import type { TraceFocus } from "@/lib/agent-trace/timeline";
import { count, dateTime, statusLabels } from "@/lib/agent-trace/metrics";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { HelpTooltip } from "@/components/ui/tooltip";
import { TraceLoading } from "./TraceLoading";
import { TraceResourceMap } from "./TraceResourceMap";
import { resourceGraphPath } from "@/lib/agent-trace/resource-graph";
import { TraceResourceTimeline } from "./TraceResourceTimeline";
import { useResourceReplay } from "@/hooks/useResourceReplay";
import { resourcesAtCursor } from "@/lib/agent-trace/resource-replay";
import { cn } from "@/lib/utils";
import "./trace-resources.css";

export function TraceResources({
  analysis,
  turnId,
  onEvidence,
  onLocate,
  active = true,
  onTurn,
  initialMapLayout = "structured",
}: {
  analysis: TraceAnalysis;
  turnId: string | null;
  onEvidence: (line: number) => void;
  onLocate: (focus: TraceFocus) => void;
  active?: boolean;
  onTurn?: (id: string | null) => void;
  initialMapLayout?: "structured" | "radial";
}) {
  const result = useQuery({
    queryKey: ["agent-trace", "resources", analysis.session.id, turnId, analysis.revision],
    queryFn: async () => {
      const snapshot = await traceApi.resources(analysis.session.id, turnId);
      if (snapshot.revision !== analysis.revision) throw new Error("日志版本已变化，请刷新分析后重试。");
      return snapshot;
    },
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [query, setQuery] = useState("");
  const [mapLayout, setMapLayout] = useState(initialMapLayout);
  const [kind, setKind] = useState("");
  const [branchId, setBranchId] = useState("root");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailPage, setDetailPage] = useState(0);
  const [detailResource, setDetailResource] = useState(selectedId);
  if (detailResource !== selectedId) {
    setDetailResource(selectedId);
    setDetailPage(0);
  }
  const [page, setPage] = useState(0);
  const [graphReset, setGraphReset] = useState(0);
  const [focus, setFocus] = useState<{ resourceId: string; nonce: number } | null>(null);
  const [focusNonce, setFocusNonce] = useState(0);
  const [following, setFollowing] = useState(false);
  const [followedKey, setFollowedKey] = useState<string | null>(null);
  const resources = result.data?.resources;
  const replay = useResourceReplay(
    analysis.session.id,
    turnId,
    analysis.revision,
    result.isSuccess,
    active,
    result.data,
  );
  const filtered = useMemo(
    () =>
      (resources ?? []).filter(
        (r) => (!kind || r.kind === kind) && (!query || r.label.toLowerCase().includes(query.toLowerCase())),
      ),
    [resources, query, kind],
  );
  const root = useMemo(() => resourceTree(filtered, analysis.session.project), [filtered, analysis.session.project]);
  const atCursor = useMemo(
    () => resourcesAtCursor(filtered, replay.cursor, replay.query.data?.entries ?? []),
    [filtered, replay.cursor, replay.query.data],
  );
  const liveCounts = resourceBranchCounts(root, atCursor);
  const currentCounts = resourceBranchCounts(
    root,
    atCursor.map((r) => ({
      ...r,
      calls: replay.cursor && r.touches.some((t) => t.line === replay.current?.moment.line) ? 1 : 0,
    })),
  );
  const path = findResourceBranch(root, branchId);
  const branch = path.at(-1) ?? root;
  const currentPage = Math.min(page, Math.max(0, Math.ceil(branch.children.length / 12) - 1));

  const selected = atCursor.find((r) => r.id === selectedId);
  const detailPages = Math.max(1, Math.ceil((selected?.touches.length ?? 0) / 50));
  const currentDetailPage = Math.min(detailPage, detailPages - 1);
  const shown = branch.children.slice(currentPage * 12, (currentPage + 1) * 12);
  const writeCount = selected?.touches.filter((t) => t.operation === "write").length ?? 0;
  function locateResource(resourceId: string) {
    const resourcePath = resourceGraphPath(root, resourceId);
    const target = resourcePath.at(-1);
    const parent = resourcePath.at(-2) ?? root;
    if (!target) return;
    setBranchId(parent.id);
    setPage(Math.max(0, Math.floor(parent.children.findIndex((n) => n.id === target.id) / 12)));
    setSelectedId(resourceId);
    setFocusNonce(focusNonce + 1);
    setFocus({ resourceId, nonce: focusNonce + 1 });
  }
  const currentResource =
    atCursor.find((r) => r.kind === "file" && r.touches.some((t) => t.line === replay.current?.moment.line)) ??
    atCursor.find((r) => r.touches.some((t) => t.line === replay.current?.moment.line));
  const currentKey = replay.current ? `${replay.current.moment.id}:${replay.current.result}` : null;
  if (following && currentResource && currentKey !== followedKey) {
    setFollowedKey(currentKey);
    locateResource(currentResource.id);
  }
  function choose(node: ResourceBranch) {
    setFollowing(false);
    setFocus(null);
    replay.pause();
    setSelectedId(node.resource?.id ?? null);
    if (node.children.length) {
      setBranchId(node.id);
      setPage(0);
      setFocus(null);
      setFollowing(false);
    }
  }
  function reset() {
    setGraphReset((value) => value + 1);
    setBranchId("root");
    setPage(0);
    setSelectedId(null);
    setFocus(null);
    setFollowing(false);
  }
  function inspect(resource: TraceResource) {
    replay.pause();
    setFollowing(false);
    locateResource(resource.id);
  }
  return (
    <section className="space-y-3" aria-label="资源地图工作区">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-1 text-sm font-medium">资源地图</h3>
        <HelpTooltip label="资源地图范围">
          资源来自明确的路径、补丁文件头、网址和工具名称。实线表示分组关系，虚线表示同一工具调用的关联，不表示执行先后。写入表示发起了写入调用，结果需查看调用状态；没有读取记录不代表从未读取。Shell
          和嵌套脚本中的文件访问可能未被识别。
        </HelpTooltip>
        <label className="relative min-w-40 flex-1 sm:max-w-xs">
          <Search className="text-muted-foreground absolute top-2.5 left-2 size-4" />
          <Input
            aria-label="搜索资源"
            placeholder="搜索资源路径或名称"
            className="pl-8"
            onKeyDown={(event) => {
              if (event.key === "Enter" && filtered[0]) {
                replay.pause();
                setFollowing(false);
                locateResource(filtered[0].id);
              }
            }}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              reset();
            }}
          />
        </label>
        <Button
          size="sm"
          variant="outline"
          disabled={!query || !filtered.length}
          onClick={() => {
            if (filtered[0]) {
              replay.pause();
              setFollowing(false);
              locateResource(filtered[0].id);
            }
          }}
        >
          定位匹配资源
        </Button>
        <NativeSelect
          aria-label="资源类型"
          className="h-9 rounded-md border px-2 text-sm"
          value={kind}
          onChange={(e) => {
            setKind(e.target.value);
            reset();
          }}
        >
          <option value="">全部类型</option>
          {Object.entries(resourceKinds).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </NativeSelect>
        <span className="text-muted-foreground text-xs" role="status">
          全范围 {count(filtered.length)} 个资源 · {count(result.data?.toolCount ?? 0)} 次工具调用
        </span>
      </div>
      {result.isPending && <TraceLoading kind="timeline" label="建立资源地图" />}
      {result.isError && (
        <div role="alert" className="text-destructive rounded-lg border p-3 text-sm">
          {String(result.error)}
          <Button size="sm" variant="ghost" onClick={() => void result.refetch()}>
            重试资源地图
          </Button>
        </div>
      )}
      {result.data?.warnings.map((w) => (
        <p key={w} role="status" className="text-warning text-xs">
          {w}
        </p>
      ))}
      {result.data && !filtered.length && (
        <p className="text-muted-foreground rounded-lg border p-8 text-center text-sm">
          {resources?.length ? "没有符合筛选条件的资源。" : "当前范围没有可识别的资源调用。"}
        </p>
      )}
      {!!filtered.length && (
        <div className="trace-resource-layout">
          <div className="bg-card min-w-0 rounded-lg border">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b p-2">
              <nav aria-label="资源层级" className="flex min-w-0 flex-wrap items-center gap-1">
                {(path.length ? path : [root]).map((node, i) => (
                  <Button
                    key={node.id}
                    size="sm"
                    variant="ghost"
                    title={node.label}
                    disabled={i === path.length - 1}
                    onClick={() => {
                      setBranchId(node.id);
                      setSelectedId(null);
                      setPage(0);
                      setFocus(null);
                      setFollowing(false);
                    }}
                    className="max-w-40 truncate"
                  >
                    {node.label}
                  </Button>
                ))}
              </nav>
              <div className="flex gap-1">
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="上一级资源"
                  disabled={path.length < 2}
                  onClick={() => {
                    setBranchId(path.at(-2)!.id);
                    setSelectedId(null);
                    setPage(0);
                    setFocus(null);
                    setFollowing(false);
                  }}
                >
                  <ArrowUp className="size-4" />
                </Button>
                <Button size="icon" variant="ghost" aria-label="重置资源地图" onClick={reset}>
                  <RotateCcw className="size-4" />
                </Button>
              </div>
            </div>
            <TraceResourceMap
              layoutMode={mapLayout}
              onLayoutModeChange={setMapLayout}
              key={`${branch.id}:${query}:${kind}:${graphReset}`}
              resources={filtered}
              liveResources={atCursor}
              branch={branch}
              counts={liveCounts}
              currentCounts={currentCounts}
              selectedId={selectedId}
              focus={focus}
              following={following}
              onFollowing={(value) => {
                setFollowing(value);
                setFollowedKey(null);
              }}
              onChoose={(node) => {
                if (node.id === branch.id) setSelectedId(null);
                else choose(node);
              }}
              onPause={replay.pause}
            />
            <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2 text-xs">
              <span className="text-muted-foreground">资源索引：{branch.children.length} 个直属节点</span>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="ghost" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>
                  上一页
                </Button>
                <span>
                  {currentPage + 1} / {Math.max(1, Math.ceil(branch.children.length / 12))}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={(currentPage + 1) * 12 >= branch.children.length}
                  onClick={() => setPage(currentPage + 1)}
                >
                  下一页
                </Button>
              </div>
            </div>
          </div>
          <aside className="bg-card min-w-0 rounded-lg border" aria-label="资源详情">
            <div className="border-b p-3">
              <h4 className="text-sm font-medium">{selected ? resourceKinds[selected.kind] : "当前层级"}</h4>
              <p className="text-muted-foreground mt-1 text-sm break-all">{selected?.label ?? branch.label}</p>
            </div>
            <div className="trace-resource-details space-y-2 p-3">
              {selected ? (
                <>
                  <p className="text-muted-foreground text-xs">
                    {count(selected.calls)} 条关联{writeCount > 0 ? " · 包含写入调用" : ""}
                  </p>
                  {detailPages > 1 && (
                    <div className="flex items-center gap-2" aria-label="资源调用明细分页">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={currentDetailPage === 0}
                        onClick={() => setDetailPage(currentDetailPage - 1)}
                      >
                        上一页
                      </Button>
                      <span className="text-muted-foreground text-xs">
                        {currentDetailPage + 1} / {detailPages}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={currentDetailPage === detailPages - 1}
                        onClick={() => setDetailPage(currentDetailPage + 1)}
                      >
                        下一页
                      </Button>
                    </div>
                  )}
                  {selected.touches.slice(currentDetailPage * 50, (currentDetailPage + 1) * 50).map((t, i) => (
                    <div key={`${t.line}:${t.operation}:${i}`} className="space-y-2 border-b py-2 last:border-b-0">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                        <span>
                          {resourceOperations[t.operation] ?? t.operation} · L{t.line}
                        </span>
                        <span
                          className={cn(
                            "text-xs",
                            t.status === "failed" ? "text-destructive" : "text-muted-foreground",
                          )}
                        >
                          {statusLabels[t.status] ?? t.status}
                        </span>
                      </div>
                      <p className="text-muted-foreground text-xs break-all">
                        {t.tool} · {dateTime(t.start)}
                      </p>
                      <div className="flex flex-wrap gap-1">
                        <Button size="sm" variant="ghost" onClick={() => onEvidence(t.line)}>
                          <FileSearch className="size-3.5" />
                          证据
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={t.start == null}
                          onClick={() => {
                            if (t.start != null)
                              onLocate({ start: t.start, end: t.end ?? t.start, line: t.line, nonce: Date.now() });
                          }}
                        >
                          <Crosshair className="size-3.5" />
                          定位轨迹
                        </Button>
                      </div>
                    </div>
                  ))}
                  {!selected.touches.length && replay.cursor && (
                    <p className="text-muted-foreground text-sm">此游标之前没有已记录的访问。</p>
                  )}
                </>
              ) : (
                shown.map((n) => (
                  <Button
                    key={n.id}
                    variant="ghost"
                    className="h-auto w-full justify-between gap-2 py-2 text-left"
                    title={n.resource?.label ?? n.label}
                    onClick={() => {
                      if (n.resource && !n.children.length) inspect(n.resource);
                      else choose(n);
                    }}
                  >
                    <span className="min-w-0 truncate">{n.label}</span>
                    <span className="text-muted-foreground shrink-0 text-xs">{liveCounts.get(n.id) ?? 0}</span>
                  </Button>
                ))
              )}
              {selected && (
                <Button size="sm" variant="outline" onClick={() => setSelectedId(null)}>
                  返回当前层级
                </Button>
              )}
            </div>
          </aside>
        </div>
      )}
      {result.data && (
        <TraceResourceTimeline
          replay={replay}
          turns={analysis.turns}
          turnId={turnId}
          onTurn={onTurn}
          onEvidence={(line) => {
            replay.pause();
            onEvidence(line);
          }}
        />
      )}
    </section>
  );
}

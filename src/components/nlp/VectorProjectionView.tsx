import { embeddingMetricHelp } from "@/lib/nlp-embedding-metric-help";
import { EmbeddingMetricHelp } from "./EmbeddingMetricHelp";
import { ChartWorkbenchFrame } from "./ChartWorkbench";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Progress } from "@/components/ui/progress";
import { Checkbox } from "@/components/ui/checkbox";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ProjectionPoint, VectorAnalysis, VectorDataset, VectorHit } from "@/lib/nlp-vector-lab";
import {
  completePcaPoints,
  directionalProjectionPoint,
  INITIAL_PROJECTION_CAMERA,
  linesInProjectionBox,
  projectionDomain,
  projectionToScreen,
  projectVector3,
  sampleProjectionRows,
  type Coordinate3,
  type ProjectionCamera,
  type ProjectionDomain,
} from "@/lib/nlp-vector-projection";
import { UmapProjectionSession } from "@/lib/nlp-vector-projection-client";
import type { UmapParameters } from "@/lib/nlp-vector-umap-engine";

type ProjectionProps = {
  report: VectorAnalysis;
  dataset?: VectorDataset;
  hits?: VectorHit[];
  query?: { x: number; y: number; z?: number };
  queryVector?: number[];
  selected: number | null;
  onSelect: (line: number) => void;
  selectionLines?: number[];
  onSelectionChange?: (lines: number[]) => void;
};
type UmapState = {
  phase: "idle" | "fitting" | "ready" | "error" | "cancelled";
  points: ProjectionPoint[];
  epoch: number;
  total: number;
  parameters?: UmapParameters;
  error?: string;
};
type Drag = {
  mode: "select" | "pan" | "rotate";
  start: { x: number; y: number };
  end: { x: number; y: number };
  camera: ProjectionCamera;
  line: number | null;
};
const EMPTY_HITS: VectorHit[] = [];
const LABEL_COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"];
const IDLE_UMAP: UmapState = { phase: "idle", points: [], epoch: 0, total: 300 };
const queryKey = "query";

function pointForRow(row: VectorDataset["rows"][number], lookup: Map<number, ProjectionPoint>): ProjectionPoint {
  return {
    line: row.line,
    label: row.label,
    id: row.id,
    documentId: row.documentId,
    metadata: row.metadata,
    x: 0,
    y: 0,
    z: 0,
    density: null,
    hub: 0,
    outlier: false,
    ...lookup.get(row.line),
    text: row.text,
  };
}

function svgPosition(element: SVGSVGElement, clientX: number, clientY: number) {
  const transform = element.getScreenCTM?.();
  if (transform && typeof DOMPoint !== "undefined") {
    const point = new DOMPoint(clientX, clientY).matrixTransform(transform.inverse());
    return { x: point.x, y: point.y };
  }
  const rect = element.getBoundingClientRect();
  return {
    x: ((clientX - rect.left) / (rect.width || 700)) * 700,
    y: ((clientY - rect.top) / (rect.height || 400)) * 400,
  };
}

export function VectorProjection(props: ProjectionProps) {
  // A collection change discards its camera and fitted model, while consecutive queries reuse them.
  return (
    <ProjectionView key={`${props.report.collection.id}:${props.report.seed}:${props.report.analysisMs}`} {...props} />
  );
}

function ProjectionView({
  report,
  dataset,
  hits = EMPTY_HITS,
  query,
  queryVector,
  selected,
  onSelect,
  selectionLines,
  onSelectionChange,
}: ProjectionProps) {
  const [expanded, setExpanded] = useState(false);
  const [method, setMethod] = useState<"PCA" | "UMAP">("PCA");
  const [dimensions, setDimensions] = useState<2 | 3>(2);
  const [colorBy, setColorBy] = useState<"label" | "density" | "hub">("label");
  const [showAll, setShowAll] = useState(false);
  const [labelSearch, setLabelSearch] = useState("");
  const [hiddenLabels, setHiddenLabels] = useState<Set<string>>(new Set());
  const [localSelection, setLocalSelection] = useState<number[]>([]);
  const [camera, setCamera] = useState<ProjectionCamera>({ ...INITIAL_PROJECTION_CAMERA });
  const [fitDomain, setFitDomain] = useState<ProjectionDomain | null>(null);
  const [dragMode, setDragMode] = useState<"select" | "pan">("select");
  const [drag, setDrag] = useState<Drag | null>(null);
  const [sampleSize, setSampleSize] = useState(768);
  const [neighbors, setNeighbors] = useState(15);
  const [minDist, setMinDist] = useState(0.1);
  const [epochs, setEpochs] = useState(300);
  const [seed, setSeed] = useState(42);
  const [umap, setUmap] = useState<UmapState>(IDLE_UMAP);
  const [extra, setExtra] = useState<{ points: ProjectionPoint[]; query?: Coordinate3; busy: boolean; error?: string }>(
    { points: [], busy: false },
  );
  const sessionRef = useRef<UmapProjectionSession | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const id = useId().replace(/:/gu, "");
  const selectedLines = selectionLines ?? localSelection;
  const selectedSet = useMemo(() => new Set(selectedLines), [selectedLines]);
  const hitLines = useMemo(() => new Set(hits.map((hit) => hit.line)), [hits]);
  const rowMap = useMemo(() => new Map(dataset?.rows.map((row) => [row.line, row]) ?? []), [dataset]);
  const reportPoints = useMemo(
    () => new Map((report.projection.allPoints ?? report.projection.points).map((point) => [point.line, point])),
    [report],
  );
  const additional = useMemo(() => {
    if (method !== "UMAP" || umap.phase !== "ready") return [];
    const fittedLines = new Set(umap.points.map((point) => point.line));
    const required = new Set([...hitLines, ...selectedLines, ...(selected !== null ? [selected] : [])]);
    return [...required]
      .filter((line) => !fittedLines.has(line))
      .slice(0, 255)
      .map((line) => rowMap.get(line))
      .filter((row): row is NonNullable<typeof row> => Boolean(row));
  }, [method, umap.phase, umap.points, hitLines, selectedLines, selected, rowMap]);
  const transformInputs = useMemo(() => {
    const inputs = additional.map((row) => ({ key: String(row.line), vector: row.vector }));
    if (method === "UMAP" && umap.phase === "ready" && queryVector) inputs.push({ key: queryKey, vector: queryVector });
    return inputs;
  }, [additional, queryVector, method, umap.phase]);
  const [previousTransform, setPreviousTransform] = useState(transformInputs);
  if (previousTransform !== transformInputs) {
    setPreviousTransform(transformInputs);
    setExtra({ points: [], busy: transformInputs.length > 0 });
  }
  const pca = useMemo(() => {
    try {
      return { points: completePcaPoints(report, dataset, hits), error: "" };
    } catch (error) {
      return { points: report.projection.points, error: String(error) };
    }
  }, [report, dataset, hits]);
  const pcaQuery = useMemo(() => {
    try {
      return queryVector
        ? projectVector3(queryVector, report.projection)
        : dimensions === 3 && query?.z === undefined
          ? undefined
          : query;
    } catch {
      return undefined;
    }
  }, [queryVector, report.projection, query, dimensions]);
  const sampleLines = useMemo(() => new Set(report.projection.points.map((point) => point.line)), [report]);
  const points = useMemo(
    () =>
      method === "PCA"
        ? pca.points.filter(
            (point) =>
              showAll ||
              sampleLines.has(point.line) ||
              hitLines.has(point.line) ||
              selectedSet.has(point.line) ||
              point.line === selected,
          )
        : [...umap.points, ...extra.points],
    [method, pca.points, showAll, sampleLines, hitLines, selectedSet, selected, umap.points, extra.points],
  );
  const labels = useMemo(() => [...new Set(points.map((point) => point.label ?? "无标签"))].sort(), [points]);
  const visible = useMemo(
    () => points.filter((point) => !hiddenLabels.has(point.label ?? "无标签")),
    [points, hiddenLabels],
  );
  const baseDomain = useMemo(
    () => projectionDomain(method === "PCA" ? pca.points : umap.points, dimensions),
    [method, pca.points, umap.points, dimensions],
  );
  const domain = fitDomain ?? baseDomain;
  const activeQuery = method === "PCA" ? pcaQuery : extra.query;
  const pointLookup = useMemo(() => new Map(points.map((point) => [point.line, point])), [points]);
  const screenPoints = useMemo(
    () =>
      visible
        .map((point) => ({ ...point, ...projectionToScreen(point, domain, camera, dimensions) }))
        .sort((a, b) => a.z - b.z),
    [visible, domain, camera, dimensions],
  );
  const screenQuery = activeQuery ? projectionToScreen(activeQuery, domain, camera, dimensions) : null;
  const selectedPoint = selected !== null ? pointLookup.get(selected) : undefined;
  const maxHub = Math.max(1, ...points.map((point) => point.hub));
  const shownHitCount = points.filter((point) => hitLines.has(point.line)).length;
  const extraRequestedCount = new Set([...hitLines, ...selectedLines, ...(selected !== null ? [selected] : [])]).size;
  const requestedParamsChanged =
    umap.phase === "ready" &&
    umap.parameters &&
    (umap.parameters.dimensions !== dimensions ||
      umap.parameters.neighbors !== Math.min(neighbors, Math.min(sampleSize, dataset?.rows.length ?? sampleSize) - 1) ||
      umap.parameters.minDist !== minDist ||
      umap.parameters.epochs !== epochs ||
      umap.parameters.seed !== seed ||
      umap.points.length !== Math.min(sampleSize, dataset?.rows.length ?? 0));
  const busy = umap.phase === "fitting" || extra.busy;

  useEffect(
    () => () => {
      sessionRef.current?.dispose();
      sessionRef.current = null;
    },
    [],
  );

  useEffect(() => {
    const session = sessionRef.current;
    if (method !== "UMAP" || umap.phase !== "ready" || !session) return;
    let active = true;
    if (!transformInputs.length) return;
    void session
      .transform(transformInputs)
      .then((coordinates) => {
        if (!active) return;
        const map = new Map(coordinates.map((point) => [point.key, point]));
        setExtra({
          points: additional.map((row) => ({ ...pointForRow(row, reportPoints), ...map.get(String(row.line))! })),
          query: map.get(queryKey),
          busy: false,
        });
      })
      .catch((error) => {
        if (active) setExtra({ points: [], busy: false, error: String(error) });
      });
    return () => {
      active = false;
    };
  }, [method, umap.phase, transformInputs, additional, reportPoints]);

  // React wheel handlers are passive in browsers; the native listener keeps zoom inside the chart.
  const attachViewport = useCallback((element: SVGSVGElement | null) => {
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      if (document.activeElement !== element) return;
      event.preventDefault();
      const position = svgPosition(element, event.clientX, event.clientY);
      const x = position.x - 350,
        y = position.y - 200;
      setCamera((previous) => {
        const zoom = Math.max(0.25, Math.min(12, previous.zoom * Math.exp(-event.deltaY * 0.0015)));
        const ratio = zoom / previous.zoom;
        return { ...previous, zoom, panX: x - (x - previous.panX) * ratio, panY: y - (y - previous.panY) * ratio };
      });
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, []);

  function choose(lines: number[]) {
    setLocalSelection(lines);
    onSelectionChange?.(lines);
    if (lines.length) onSelect(lines[0]);
  }
  function resetView() {
    setCamera({ ...INITIAL_PROJECTION_CAMERA });
    setFitDomain(null);
  }
  function cancelUmap() {
    sessionRef.current?.dispose();
    sessionRef.current = null;
    setUmap({ ...IDLE_UMAP, phase: "cancelled" });
    setExtra({ points: [], busy: false });
  }
  function changeMethod(next: "PCA" | "UMAP") {
    if (next === method) return;
    cancelUmap();
    setMethod(next);
    resetView();
    setHiddenLabels(new Set());
    if (next === "UMAP") setUmap(IDLE_UMAP);
  }
  function changeDimensions(next: 2 | 3) {
    if (next === dimensions) return;
    if (method === "UMAP") {
      cancelUmap();
      setUmap(IDLE_UMAP);
    }
    setDimensions(next);
    resetView();
  }
  async function fitUmap() {
    const rows = dataset?.collection.id === report.collection.id ? dataset.rows : undefined;
    if (!rows) {
      setUmap({ ...IDLE_UMAP, phase: "error", error: "缺少原始向量，请重新载入向量库。" });
      return;
    }
    if (!Number.isInteger(sampleSize) || sampleSize < 4 || sampleSize > 2048) {
      setUmap({ ...IDLE_UMAP, phase: "error", error: "UMAP 抽样数应为 4–2048。" });
      return;
    }
    sessionRef.current?.dispose();
    sessionRef.current = null;
    const parameters = {
      dimensions,
      neighbors: Math.min(neighbors, Math.min(sampleSize, rows.length) - 1),
      minDist,
      epochs,
      seed,
    };
    setUmap({ ...IDLE_UMAP, phase: "fitting", total: epochs, parameters });
    setExtra({ points: [], busy: false });
    resetView();
    let session: UmapProjectionSession | null = null;
    try {
      const sampled = sampleProjectionRows(rows, sampleSize, seed);
      session = new UmapProjectionSession();
      sessionRef.current = session;
      const current = session;
      const coordinates = await session.fit(
        sampled.map((row) => ({ key: String(row.line), vector: row.vector })),
        parameters,
        (epoch, total) => {
          if (sessionRef.current === current) setUmap((previous) => ({ ...previous, epoch, total }));
        },
      );
      if (sessionRef.current !== session) return;
      const map = new Map(coordinates.map((point) => [point.key, point]));
      setUmap({
        phase: "ready",
        points: sampled.map((row) => ({ ...pointForRow(row, reportPoints), ...map.get(String(row.line))! })),
        epoch: epochs,
        total: epochs,
        parameters,
      });
    } catch (error) {
      if (session && sessionRef.current !== session) return;
      session?.dispose();
      sessionRef.current = null;
      setUmap({ ...IDLE_UMAP, phase: "error", error: error instanceof Error ? error.message : String(error) });
    }
  }
  function localPosition(event: ReactPointerEvent<SVGSVGElement>) {
    return svgPosition(event.currentTarget, event.clientX, event.clientY);
  }
  function pointerDown(event: ReactPointerEvent<SVGSVGElement>) {
    if (event.button !== 0) return;
    event.currentTarget.focus();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 合成事件没有活动指针时 jsdom 与浏览器会抛 NotFoundError；元素内的拖拽不依赖捕获。
    }
    const start = localPosition(event);
    const target = event.target as Element;
    const line = target.getAttribute("data-line");
    const next: Drag = {
      start,
      end: start,
      camera,
      mode: event.shiftKey ? "select" : dimensions === 3 ? (event.altKey ? "pan" : "rotate") : dragMode,
      line: line ? Number(line) : null,
    };
    dragRef.current = next;
    setDrag(next);
  }
  function pointerMove(event: ReactPointerEvent<SVGSVGElement>) {
    const current = dragRef.current;
    if (!current) return;
    const end = localPosition(event),
      dx = end.x - current.start.x,
      dy = end.y - current.start.y;
    const next = { ...current, end };
    dragRef.current = next;
    setDrag(next);
    if (current.mode === "pan")
      setCamera({ ...current.camera, panX: current.camera.panX + dx, panY: current.camera.panY + dy });
    if (current.mode === "rotate")
      setCamera({
        ...current.camera,
        yaw: current.camera.yaw + dx * 0.008,
        pitch: Math.max(-Math.PI / 2, Math.min(Math.PI / 2, current.camera.pitch + dy * 0.008)),
      });
  }
  function pointerUp(event: ReactPointerEvent<SVGSVGElement>) {
    const current = dragRef.current;
    if (!current) return;
    const end = localPosition(event);
    if (Math.hypot(end.x - current.start.x, end.y - current.start.y) < 5) {
      if (current.line !== null) {
        choose([current.line]);
      }
    } else if (current.mode === "select") choose(linesInProjectionBox(screenPoints, current.start, end));
    dragRef.current = null;
    setDrag(null);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  }
  function pointColor(point: ProjectionPoint) {
    if (colorBy === "label") return LABEL_COLORS[labels.indexOf(point.label ?? "无标签") % LABEL_COLORS.length];
    if (colorBy === "density" && point.density === null) return "var(--muted-foreground)";
    const ratio = colorBy === "hub" ? point.hub / maxHub : ((point.density ?? -1) + 1) / 2;
    return `color-mix(in srgb, var(--chart-1) ${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%, var(--muted-foreground))`;
  }
  function toggleLabel(label: string) {
    const next = new Set(hiddenLabels);
    if (next.has(label)) next.delete(label);
    else next.add(label);
    setHiddenLabels(next);
    choose(next.size ? points.filter((point) => !next.has(point.label ?? "无标签")).map((point) => point.line) : []);
  }
  const selectedRows = selectedLines.slice(0, 100).map((line) => ({
    line,
    row: rowMap.get(line),
    point: pointLookup.get(line),
  }));
  const outsideQuery =
    screenQuery && (screenQuery.x < 12 || screenQuery.x > 688 || screenQuery.y < 12 || screenQuery.y > 388);

  return (
    <ChartWorkbenchFrame title="向量空间投影" help={embeddingMetricHelp("projection")} onExpandedChange={setExpanded}>
      {() => (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2 text-xs">
                方法
                <NativeSelect
                  aria-label="投影方法"
                  className="bg-background rounded-md border p-1.5"
                  value={method}
                  onChange={(event) => changeMethod(event.target.value as "PCA" | "UMAP")}
                >
                  <NativeSelectOption>PCA</NativeSelectOption>
                  <NativeSelectOption>UMAP</NativeSelectOption>
                </NativeSelect>
              </label>
              <label className="flex items-center gap-2 text-xs">
                维度
                <NativeSelect
                  aria-label="投影维度"
                  className="bg-background rounded-md border p-1.5"
                  value={dimensions}
                  onChange={(event) => changeDimensions(Number(event.target.value) as 2 | 3)}
                >
                  <NativeSelectOption value="2">二维</NativeSelectOption>
                  <NativeSelectOption value="3" disabled={method === "PCA" && report.projection.components.length < 3}>
                    三维
                  </NativeSelectOption>
                </NativeSelect>
              </label>
              <label className="flex items-center gap-2 text-xs">
                着色
                <NativeSelect
                  aria-label="投影着色"
                  className="bg-background rounded-md border p-1.5"
                  value={colorBy}
                  onChange={(event) => setColorBy(event.target.value as typeof colorBy)}
                >
                  <NativeSelectOption value="label">分组标签</NativeSelectOption>
                  <NativeSelectOption value="density">邻域密度</NativeSelectOption>
                  <NativeSelectOption value="hub">Hubness</NativeSelectOption>
                </NativeSelect>
              </label>
            </div>
          </div>
          {method === "UMAP" && (
            <div className="bg-muted/30 space-y-3 rounded-lg border p-3">
              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-3">
                <label htmlFor={`${id}-sample`} className="space-y-2 text-xs">
                  拟合抽样上限
                  <Input
                    aria-label="UMAP 抽样上限"
                    id={`${id}-sample`}
                    type="number"
                    min={4}
                    max={2048}
                    value={sampleSize}
                    disabled={busy}
                    onChange={(event) => setSampleSize(Number(event.target.value))}
                  />
                </label>
                <label htmlFor={`${id}-neighbors`} className="space-y-2 text-xs">
                  近邻数
                  <Input
                    aria-label="UMAP 近邻数"
                    id={`${id}-neighbors`}
                    type="number"
                    min={2}
                    max={100}
                    value={neighbors}
                    disabled={busy}
                    onChange={(event) => setNeighbors(Number(event.target.value))}
                  />
                </label>
                <label htmlFor={`${id}-distance`} className="space-y-2 text-xs">
                  最小距离
                  <Input
                    aria-label="UMAP 最小距离"
                    id={`${id}-distance`}
                    type="number"
                    min={0}
                    max={1}
                    step={0.05}
                    value={minDist}
                    disabled={busy}
                    onChange={(event) => setMinDist(Number(event.target.value))}
                  />
                </label>
                <label htmlFor={`${id}-epochs`} className="space-y-2 text-xs">
                  训练轮数
                  <Input
                    aria-label="UMAP 训练轮数"
                    id={`${id}-epochs`}
                    type="number"
                    min={60}
                    max={999}
                    step={3}
                    value={epochs}
                    disabled={busy}
                    onChange={(event) => setEpochs(Number(event.target.value))}
                  />
                </label>
                <label htmlFor={`${id}-seed`} className="space-y-2 text-xs">
                  随机种子
                  <Input
                    aria-label="UMAP 随机种子"
                    id={`${id}-seed`}
                    type="number"
                    min={0}
                    max={4294967295}
                    value={seed}
                    disabled={busy}
                    onChange={(event) => setSeed(Number(event.target.value))}
                  />
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Button size="sm" disabled={busy || !dataset || dataset.rows.length < 4} onClick={() => void fitUmap()}>
                  计算 UMAP
                </Button>
                {busy && (
                  <Button size="sm" variant="outline" onClick={cancelUmap}>
                    取消投影
                  </Button>
                )}
                <span className="text-muted-foreground text-xs">
                  余弦距离 · 最多 2048 条固定种子抽样 · 近邻数自动限制为样本数 − 1 · 训练轮数为 3 的倍数
                </span>
              </div>
              {!dataset && (
                <p role="status" className="text-xs">
                  需要载入原始向量后才能计算 UMAP。
                </p>
              )}
              {dataset && dataset.rows.length < 4 && (
                <p role="status" className="text-xs">
                  UMAP 至少需要 4 条向量，请使用 PCA 查看当前语料。
                </p>
              )}
              {umap.phase === "fitting" && (
                <div role="status" className="space-y-1 text-xs">
                  <p>{umap.epoch === 0 ? "构建邻域图…" : `优化投影：${umap.epoch} / ${umap.total} 轮`}</p>
                  <Progress className="w-full" max={umap.total} value={umap.epoch} aria-label="UMAP 拟合进度" />
                </div>
              )}
              {umap.phase === "cancelled" && (
                <p role="status" className="text-xs">
                  投影已取消，拟合模型已释放。
                </p>
              )}
              {umap.error && (
                <p role="alert" className="text-destructive text-xs">
                  {umap.error}
                </p>
              )}
              {requestedParamsChanged && (
                <p role="status" className="text-xs">
                  参数已修改，当前图仍使用上一次拟合参数；点击“计算 UMAP”更新。
                </p>
              )}
            </div>
          )}
          <p className="text-muted-foreground text-xs">
            {method === "PCA"
              ? `PCA ${dimensions}D · 当前显示 ${visible.length} / ${report.collection.count} 条 · 前 ${dimensions} 个主成分解释 ${((dimensions === 3 ? (report.projection.explained3d ?? report.projection.explained) : report.projection.explained) * 100).toFixed(1)}% 方差。`
              : umap.phase === "ready"
                ? `UMAP ${umap.parameters?.dimensions}D · 拟合 ${umap.points.length} / ${report.collection.count} 条，补投影 ${extra.points.length} 条 · K=${umap.parameters?.neighbors} · minDist=${umap.parameters?.minDist} · ${umap.parameters?.epochs} 轮 · 种子 ${umap.parameters?.seed}。`
                : "UMAP 计算完成后显示投影。"}
            {method === "PCA"
              ? " Query 与命中使用同一 PCA 投影基。"
              : " 新 Query 与额外命中通过已拟合模型 transform；连续查询不会重拟合。"}
            {method === "PCA" && <EmbeddingMetricHelp metric="projectionVariance" label="投影解释方差" />}
          </p>
          {pca.error && method === "PCA" && (
            <p role="alert" className="text-destructive text-xs">
              {pca.error}
            </p>
          )}
          {query && !queryVector && (method === "UMAP" || (dimensions === 3 && query.z === undefined)) && (
            <p role="status" className="text-xs">
              此查询快照未保存原始向量，当前投影中无法定位 Query；请重新运行检索。
            </p>
          )}
          {extra.error && method === "UMAP" && (
            <p role="alert" className="text-destructive text-xs">
              {extra.error}
            </p>
          )}
          {extra.busy && (
            <p role="status" className="text-xs">
              正在补投影 Query 与命中…
            </p>
          )}
          {method === "UMAP" && extraRequestedCount > 255 && (
            <p role="status" className="text-xs">
              UMAP 每次最多补投影 255 条语料，优先包含全部 Top-K 命中；完整选择保留在下方原文列表中。
            </p>
          )}
          {hits.length > 0 && (
            <p role="status" className="text-xs">
              已定位 {shownHitCount} / {hits.length} 条命中；标签筛选后可见{" "}
              {visible.filter((point) => hitLines.has(point.line)).length} 条。
              {shownHitCount < hits.length &&
                !extra.busy &&
                " 缺少原始向量或投影尚未完成，未定位命中仍可在检索列表查看。"}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {method === "PCA" && (
              <label className="mr-2 flex items-center gap-2 text-xs">
                <Checkbox checked={showAll} onCheckedChange={(event) => setShowAll(event === true)} />
                显示全库投影
              </label>
            )}
            {dimensions === 2 && (
              <>
                <Button
                  size="sm"
                  variant={dragMode === "select" ? "secondary" : "outline"}
                  onClick={() => setDragMode("select")}
                >
                  框选
                </Button>
                <Button
                  size="sm"
                  variant={dragMode === "pan" ? "secondary" : "outline"}
                  onClick={() => setDragMode("pan")}
                >
                  平移
                </Button>
              </>
            )}
            <Button
              size="sm"
              variant="outline"
              aria-label="放大投影"
              onClick={() => setCamera((value) => ({ ...value, zoom: Math.min(12, value.zoom * 1.3) }))}
            >
              放大
            </Button>
            <Button
              size="sm"
              variant="outline"
              aria-label="缩小投影"
              onClick={() => setCamera((value) => ({ ...value, zoom: Math.max(0.25, value.zoom / 1.3) }))}
            >
              缩小
            </Button>
            <Button size="sm" variant="outline" onClick={resetView}>
              重置视图
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setFitDomain(projectionDomain([...visible, ...(activeQuery ? [activeQuery] : [])], dimensions));
                setCamera({ ...INITIAL_PROJECTION_CAMERA });
              }}
            >
              适应全部点
            </Button>
          </div>
          <p id={`${id}-help`} className="text-muted-foreground text-xs">
            {dimensions === 3
              ? "拖动旋转；Alt + 拖动平移；Shift + 拖动框选。"
              : "选择框选或平移后拖动；Shift + 拖动始终框选。"}{" "}
            聚焦图表后滚轮缩放，方向键定位样本，Enter 选择，Esc 清除。坐标范围保持稳定；“适应全部点”包含 Query。
          </p>
          {outsideQuery && (
            <p role="status" className="text-xs">
              Query 在当前视图范围外，可使用“适应全部点”定位。
            </p>
          )}
          <svg
            ref={attachViewport}
            viewBox="0 0 700 400"
            className={`focus-windows w-full touch-none rounded-md border ${expanded ? "h-[max(340px,58dvh)]" : "max-h-[520px]"}`}
            style={{ cursor: dimensions === 3 || dragMode === "pan" ? "grab" : "crosshair" }}
            role="listbox"
            tabIndex={0}
            aria-label={`${method} ${dimensions}维向量空间散点图`}
            aria-describedby={`${id}-help`}
            aria-activedescendant={
              selected !== null && visible.some((point) => point.line === selected)
                ? `${id}-line-${selected}`
                : undefined
            }
            onPointerDown={pointerDown}
            onPointerMove={pointerMove}
            onPointerUp={pointerUp}
            onPointerCancel={() => {
              dragRef.current = null;
              setDrag(null);
            }}
            onKeyDown={(event) => {
              if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
                event.preventDefault();
                const line = directionalProjectionPoint(screenPoints, selected, event.key as "ArrowLeft");
                if (line !== null) onSelect(line);
              } else if ((event.key === "Enter" || event.key === " ") && selected !== null) {
                event.preventDefault();
                choose([selected]);
              } else if (event.key === "Escape") {
                choose([]);
                setHiddenLabels(new Set());
              } else if (event.key === "+" || event.key === "=") {
                event.preventDefault();
                setCamera((value) => ({ ...value, zoom: Math.min(12, value.zoom * 1.3) }));
              } else if (event.key === "-") {
                event.preventDefault();
                setCamera((value) => ({ ...value, zoom: Math.max(0.25, value.zoom / 1.3) }));
              }
            }}
          >
            <defs>
              <clipPath id={`${id}-clip`}>
                <rect x={1} y={1} width={698} height={398} />
              </clipPath>
            </defs>
            <g clipPath={`url(#${id}-clip)`}>
              <path d="M28 18V370H680" fill="none" stroke="var(--border)" />
              {screenQuery &&
                screenPoints
                  .filter((point) => hitLines.has(point.line))
                  .map((point) => (
                    <line
                      key={`link-${point.line}`}
                      x1={screenQuery.x}
                      y1={screenQuery.y}
                      x2={point.x}
                      y2={point.y}
                      stroke="var(--foreground)"
                      strokeOpacity={0.25}
                      strokeDasharray="3 4"
                    />
                  ))}
              {screenPoints.map((point) => (
                <circle
                  key={point.line}
                  id={`${id}-line-${point.line}`}
                  data-line={point.line}
                  role="option"
                  aria-selected={point.line === selected || selectedSet.has(point.line)}
                  aria-label={`源行 ${point.line}，${point.label ?? "无标签"}，${point.text}`}
                  cx={point.x}
                  cy={point.y}
                  r={point.line === selected ? 7 : hitLines.has(point.line) || selectedSet.has(point.line) ? 5.5 : 3.5}
                  fill={pointColor(point)}
                  fillOpacity={hits.length && !hitLines.has(point.line) ? 0.3 : 0.9}
                  stroke={
                    point.line === selected || selectedSet.has(point.line) || hitLines.has(point.line)
                      ? "var(--foreground)"
                      : "var(--card)"
                  }
                  strokeWidth={point.line === selected ? 2.5 : 1}
                  strokeDasharray={
                    colorBy === "label" && labels.indexOf(point.label ?? "无标签") >= LABEL_COLORS.length
                      ? "2 1"
                      : undefined
                  }
                >
                  <title>{`行 ${point.line} · ${point.label ?? "无标签"}\n密度 ${point.density?.toFixed(4) ?? "未纳入密度分析"} · Hub ${point.hub}\n${point.text}`}</title>
                </circle>
              ))}
              {screenQuery && (
                <g aria-label="Query 投影点">
                  <path
                    d={`M${screenQuery.x} ${screenQuery.y - 9}l9 9 -9 9 -9 -9Z`}
                    fill="var(--foreground)"
                    stroke="var(--background)"
                    strokeWidth={2}
                  />
                  <text x={screenQuery.x + 12} y={screenQuery.y - 12} fill="var(--foreground)" fontSize={12}>
                    Query ◆
                  </text>
                </g>
              )}
              {drag?.mode === "select" && (
                <rect
                  x={Math.min(drag.start.x, drag.end.x)}
                  y={Math.min(drag.start.y, drag.end.y)}
                  width={Math.abs(drag.end.x - drag.start.x)}
                  height={Math.abs(drag.end.y - drag.start.y)}
                  fill="var(--primary)"
                  fillOpacity={0.12}
                  stroke="var(--foreground)"
                  strokeDasharray="4 2"
                  pointerEvents="none"
                />
              )}
            </g>
            {dimensions === 2 ? (
              <>
                <text x={655} y={391} fill="var(--muted-foreground)" fontSize={11}>
                  {method === "PCA" ? "PC1" : "U1"}
                </text>
                <text x={8} y={15} fill="var(--muted-foreground)" fontSize={11}>
                  {method === "PCA" ? "PC2" : "U2"}
                </text>
              </>
            ) : (
              ["1", "2", "3"].map((axis, index) => {
                const origin = projectionToScreen(domain.center, domain, { ...camera, zoom: 1, panX: 0, panY: 0 }, 3);
                const endpoint = projectionToScreen(
                  {
                    x: domain.center.x + (index === 0 ? domain.scale * 35 : 0),
                    y: domain.center.y + (index === 1 ? domain.scale * 35 : 0),
                    z: domain.center.z + (index === 2 ? domain.scale * 35 : 0),
                  },
                  domain,
                  { ...camera, zoom: 1, panX: 0, panY: 0 },
                  3,
                );
                const x = 55 + endpoint.x - origin.x,
                  y = 347 + endpoint.y - origin.y;
                return (
                  <g key={axis} aria-hidden="true">
                    <line x1={55} y1={347} x2={x} y2={y} stroke="var(--foreground)" />
                    <text x={x + 3} y={y - 3} fontSize={10} fill="var(--foreground)">
                      {method === "PCA" ? "PC" : "U"}
                      {axis}
                    </text>
                  </g>
                );
              })
            )}
          </svg>
          {colorBy === "label" ? (
            <details open={labels.length <= 8} className="rounded-lg border p-3">
              <summary className="cursor-pointer text-xs">
                分组筛选 · {labels.length} 组 · 隐藏 {hiddenLabels.size} 组
              </summary>
              <div className="mt-3 space-y-2">
                <Input
                  aria-label="搜索投影标签"
                  placeholder="按标签名称筛选图例"
                  value={labelSearch}
                  onChange={(event) => setLabelSearch(event.target.value)}
                />
                <div className="flex max-h-40 flex-wrap gap-x-4 gap-y-2 overflow-auto">
                  {labels
                    .filter((label) => label.toLocaleLowerCase().includes(labelSearch.toLocaleLowerCase()))
                    .map((label) => (
                      <label key={label} className="flex max-w-full items-center gap-1.5 text-xs">
                        <Checkbox checked={!hiddenLabels.has(label)} onCheckedChange={() => toggleLabel(label)} />
                        <span
                          aria-hidden="true"
                          style={{ color: LABEL_COLORS[labels.indexOf(label) % LABEL_COLORS.length] }}
                        >
                          ●
                        </span>
                        <span className="break-all">{label}</span>
                        <span className="text-muted-foreground">
                          {points.filter((point) => (point.label ?? "无标签") === label).length}
                        </span>
                      </label>
                    ))}
                </div>
                {labels.length > LABEL_COLORS.length && (
                  <p className="text-muted-foreground text-xs">
                    颜色按组循环，后续组使用虚线描边；使用标签名称筛选以区分分组。
                  </p>
                )}
              </div>
            </details>
          ) : (
            <div className="max-w-sm space-y-1 text-xs">
              <div
                className="h-2 rounded border"
                style={{ background: "linear-gradient(to right, var(--muted-foreground), var(--chart-1))" }}
                aria-hidden="true"
              />
              <div className="flex justify-between">
                <span>{colorBy === "density" ? "−1" : "0"}</span>
                <span>{colorBy === "density" ? "0" : Math.round(maxHub / 2)}</span>
                <span>{colorBy === "density" ? "1" : maxHub}</span>
              </div>
              <p className="text-muted-foreground">
                {colorBy === "density"
                  ? "连续色带表示余弦密度；未纳入分析的点显示灰色，具体值见明细。"
                  : "连续色带表示被选为近邻的次数，具体次数见明细。"}
              </p>
            </div>
          )}
          {selectedPoint && (
            <p aria-live="polite" className="bg-muted/40 rounded-md p-3 text-xs leading-relaxed">
              源行 {selectedPoint.line} · {selectedPoint.label ?? "无标签"} · Hub {selectedPoint.hub} · 密度{" "}
              {selectedPoint.density?.toFixed(4) ?? "未分析"}
              <br />
              {rowMap.get(selectedPoint.line)?.text ?? selectedPoint.text}
            </p>
          )}
          {selectedLines.length > 0 && (
            <div className="space-y-2 rounded-lg border p-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-medium">选中语料 · {selectedLines.length} 条</h4>
                <Button size="sm" variant="ghost" onClick={() => choose([])}>
                  清除选择
                </Button>
              </div>
              <div className="max-h-72 space-y-1 overflow-auto" role="list" aria-label="投影选中语料">
                {selectedRows.slice(0, 100).map(({ line, row, point }) => (
                  <div key={line} role="listitem">
                    <Button
                      variant="ghost"
                      size="bare"
                      type="button"
                      onClick={() => onSelect(line)}
                      className="hover:bg-muted w-full rounded p-2 text-left text-xs"
                    >
                      <span className="font-medium">
                        源行 {line} · {row?.label ?? point?.label ?? "无标签"}
                      </span>
                      <span className="mt-1 block break-words whitespace-pre-wrap">
                        {row?.text ?? point?.text ?? "此行未包含在当前投影数据中，可从库明细定位。"}
                      </span>
                    </Button>
                  </div>
                ))}
              </div>
              {selectedLines.length > 100 && (
                <p className="text-muted-foreground text-xs">
                  当前显示前 100 条原文，完整 {selectedLines.length} 行选择已传递给分析结果。
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </ChartWorkbenchFrame>
  );
}

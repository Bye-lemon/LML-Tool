import { useState } from "react";
import { CartesianChart } from "@/components/charts/CartesianChart";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AlertTriangle, CheckCircle2, Copy } from "@/components/ui/fluent-icons";
import { groupDigits, gib, countParams } from "@/lib/model-memory-params";
import type { MemoryEstimate, MemorySweep } from "@/lib/model-memory";
import { MemorySunburst, segmentTint, type CompositionSlice } from "./MemorySunburst";
import { overheadParts } from "./memory-calc";

export interface CompositionChild {
  key: string;
  label: string;
  detail: string;
  bytes: number;
}

export interface CompositionRow {
  key: string;
  label: string;
  detail: string;
  bytes: number;
  children: CompositionChild[];
}

const gb = (bytes: number) => (bytes / 1024 ** 3).toFixed(2);

function weightChildren(estimate: MemoryEstimate): CompositionChild[] {
  const dtypes = estimate.weights.dtypes;
  const total = estimate.weights.totalBytes ?? estimate.weights.bytes;
  const perGpu = estimate.weights.bytes;
  if (dtypes.length === 0) return [];
  return dtypes.map((item) => ({
    key: "weights:" + item.dtype,
    label: item.dtype,
    detail: countParams(item.parameters) + " 参数",
    bytes: dtypes.length === 1 || total === 0 ? perGpu : Math.round((item.bytes / total) * perGpu),
  }));
}

function compositionRows(estimate: MemoryEstimate): CompositionRow[] {
  const tp = estimate.tensorParallel ?? 1;
  const kv = estimate.kvCache;
  const others = Math.max(0, (kv.otherLayers ?? 0) + (kv.stateLayers ?? 0));
  const rows: CompositionRow[] = [
    {
      key: "weights",
      label: "权重",
      detail:
        (estimate.weightDtype === "auto" ? "按文件精度" : estimate.weightDtype.toUpperCase()) +
        " · " +
        countParams(estimate.weights.parameters) +
        " 参数" +
        (tp > 1 ? " · TP " + tp : "") +
        ((estimate.weights.experts ?? 0) > 1 && tp > 1 ? " · EP " + tp : ""),
      bytes: estimate.weights.bytes,
      children: weightChildren(estimate),
    },
    {
      key: "kv",
      label: "KV 缓存",
      detail:
        kv.dtype +
        " · " +
        groupDigits(kv.tokens) +
        " × " +
        kv.batchSize +
        (kv.layers ? " · " + kv.layers + " 层" : "") +
        (others > 0 ? "（全 " + (kv.fullLayers ?? 0) + " / 其他 " + others + "）" : ""),
      bytes: kv.bytes,
      children: [],
    },
  ];
  if (estimate.overhead.encoder > 0) {
    rows.push({
      key: "encoder",
      label: "编码器",
      detail: "视觉 / 音频塔峰值",
      bytes: estimate.overhead.encoder,
      children: [],
    });
  }
  const parts = overheadParts(estimate);
  if (parts.length > 0) {
    rows.push({
      key: "overhead",
      label: "运行时开销",
      detail: parts.map((part) => part.label).join(" · "),
      bytes: estimate.overhead.bytes,
      children: parts.map((part) => ({
        key: part.key,
        label: part.label,
        detail: "",
        bytes: part.bytes,
      })),
    });
  }
  return rows;
}

const sliceFor = (rows: CompositionRow[], estimate: MemoryEstimate): CompositionSlice[] =>
  rows.map((row, index) => ({
    key: row.key,
    label: row.label,
    value: row.bytes,
    percent: estimate.total > 0 ? (row.bytes / estimate.total) * 100 : 0,
    index,
  })) as CompositionSlice[];

export function MemoryResult({
  estimate,
  sweep,
  previousTotal,
  stale,
  selected,
  onSelect,
  onCopy,
  copied,
}: {
  estimate: MemoryEstimate;
  sweep: MemorySweep | null;
  previousTotal: number | null;
  stale: boolean;
  selected: string | null;
  onSelect: (key: string) => void;
  onCopy: () => void;
  copied: boolean;
}) {
  const rows = compositionRows(estimate);
  const slices = sliceFor(rows, estimate);
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const toggle = (key: string) =>
    setCollapsed((current) => (current.includes(key) ? current.filter((item) => item !== key) : current.concat(key)));
  const capacity = estimate.gpuMemoryBytes;
  const usable = estimate.usableGpuMemoryBytes;
  const totalGib = estimate.total / 1024 ** 3;
  const capacityGib = capacity ? capacity / 1024 ** 3 : null;
  const delta = previousTotal !== null && previousTotal !== estimate.total ? estimate.total - previousTotal : null;
  const headroom = usable !== null ? (usable - estimate.total) / 1024 ** 3 : null;
  const sweepRows = sweep
    ? sweep.points.map((point) => ({
        tokens: point.tokens,
        weights: estimate.weights.bytes / 1024 ** 3,
        kv: point.kv / 1024 ** 3,
        overhead: Math.max(0, (point.total - point.kv - estimate.weights.bytes) / 1024 ** 3),
      }))
    : [];
  const lastSweep = sweep && sweep.points.length > 0 ? sweep.points[sweep.points.length - 1] : null;
  const spanTokens = Math.max(lastSweep ? lastSweep.tokens : 0, estimate.contextLength);
  const kvStep =
    sweep && sweep.points.length > 1
      ? (sweep.points[sweep.points.length - 1].total - sweep.points[0].total) / 1024 ** 3
      : null;

  return (
    <div role="region" aria-label="估算结果" className="flex min-w-0 flex-col gap-3">
      <section className="bg-card border-border/70 rounded-lg border px-4 py-3">
        <div className="flex items-start justify-between gap-6">
          <div className="min-w-0">
            <div className="text-muted-foreground flex items-center gap-2 text-[11.5px] tracking-wide">
              单卡合计
              {stale && (
                <span className="text-warning border-warning/40 bg-warning/10 rounded border px-1 text-[10.5px] leading-4">
                  参数已修改
                </span>
              )}
            </div>
            <div className="mt-0.5 flex flex-wrap items-baseline gap-1.5">
              <span className="text-[44px] leading-[46px] font-semibold tracking-tight tabular-nums">
                {totalGib.toFixed(2)}
              </span>
              <span className="text-muted-foreground text-[15px]">GiB</span>
              {delta !== null && (
                <span
                  className={
                    delta > 0
                      ? "text-warning ml-1 text-[11.5px] tabular-nums"
                      : "text-success ml-1 text-[11.5px] tabular-nums"
                  }
                >
                  {delta > 0 ? "+" : "−"}
                  {(Math.abs(delta) / 1024 ** 3).toFixed(2)} GiB
                </span>
              )}
            </div>
            <div className="text-muted-foreground mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              <span className="break-all">
                {estimate.source === "local"
                  ? estimate.repository
                  : estimate.repository + " @ " + estimate.revision.slice(0, 8)}
              </span>
              <span className="text-border">·</span>
              <span>{countParams(estimate.parameters)} 参数</span>
              <span className="text-border">·</span>
              <span>
                {groupDigits(estimate.contextLength)} tokens × {estimate.batchSize}
              </span>
              {estimate.engine && (
                <>
                  <span className="text-border">·</span>
                  <span className="bg-muted rounded px-1.5 text-[11px]">{estimate.engine}</span>
                </>
              )}

              {estimate.quantization && (
                <span className="bg-muted rounded px-1.5 text-[11px]">{estimate.quantization}</span>
              )}
              {estimate.fallback && <span className="bg-muted rounded px-1.5 text-[11px]">HF-Mirror</span>}
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1 text-right">
            <p className="text-muted-foreground text-[11.5px]">
              推荐 <b className="text-foreground text-[13px] tabular-nums">{gib(estimate.recommendedGpuMemory)}</b> · 按{" "}
              {Math.round(estimate.utilization * 100)}% 利用率
            </p>
            {capacityGib !== null ? (
              estimate.fits ? (
                <p className="text-success flex items-center gap-1 text-xs font-semibold">
                  <CheckCircle2 className="size-3.5" /> 可放入 {capacityGib.toFixed(0)} GiB
                  {headroom !== null && headroom >= 0
                    ? " · 余 " + headroom.toFixed(2) + " GiB 到 " + Math.round(estimate.utilization * 100) + "% 线"
                    : ""}
                </p>
              ) : (
                <p className="text-warning flex items-center gap-1 text-xs font-semibold">
                  <AlertTriangle className="size-3.5" /> {capacityGib.toFixed(0)} GiB 放不下 · 至少{" "}
                  {Math.max(2, Math.ceil(estimate.total / (capacity ?? estimate.total) / estimate.utilization))} 卡
                </p>
              )
            ) : (
              <p className="text-muted-foreground text-[11px]">未填显存，运行时按 80 GiB 估算开销</p>
            )}
            <button
              type="button"
              onClick={onCopy}
              className="text-foreground border-border hover:bg-control-hover focus-windows mt-1 inline-flex h-7 items-center gap-1.5 rounded border px-2 text-xs"
            >
              <Copy className="size-3.5" /> {copied ? "已复制" : "复制结论"}
            </button>
          </div>
        </div>

        <div
          className="bg-muted relative mt-3 flex h-3 overflow-hidden rounded-sm"
          role="img"
          aria-label={"单卡 " + gib(estimate.total)}
        >
          {slices.map((slice, index) => (
            <span
              key={slice.key}
              style={{
                width: (capacity ? (slice.value / capacity) * 100 : slice.percent) + "%",
                background: segmentTint(index),
              }}
            />
          ))}
          {capacity && (
            <span
              className="border-warning/70 absolute inset-y-0 border-l border-dashed"
              style={{ left: estimate.utilization * 100 + "%" }}
            />
          )}
        </div>
        <div className="text-muted-foreground mt-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11.5px]">
          {slices.map((slice, index) => (
            <span key={slice.key} className="inline-flex items-center gap-1.5">
              <i aria-hidden="true" className="size-2 rounded-sm" style={{ background: segmentTint(index) }} />
              {slice.label}{" "}
              <b className="text-foreground font-mono text-[11.5px]">{(slice.value / 1024 ** 3).toFixed(2)}</b>
            </span>
          ))}
          {capacityGib !== null && (
            <span className="ml-auto">
              占用 {capacityGib.toFixed(0)} GiB 的{" "}
              <b className="text-foreground">{((estimate.total / (capacity ?? estimate.total)) * 100).toFixed(1)}%</b>
              {estimate.fits ? "，低于上限" : "，超出上限"}
            </span>
          )}
        </div>
      </section>

      <div className="grid items-start gap-3 @min-[74rem]/result:grid-cols-2">
        <section className="bg-card border-border/70 rounded-lg border px-4 py-3">
          <div className="flex items-baseline justify-between">
            <h2 className="text-[12.5px] font-semibold">构成</h2>
            <span className="text-muted-foreground text-[10.5px]">点任一行或扇区查看计算过程</span>
          </div>
          <div className="mt-1 grid items-center gap-4 @min-[34rem]/result:grid-cols-[232px_minmax(0,1fr)]">
            <MemorySunburst
              slices={slices}
              total={estimate.total}
              selected={selected}
              onSelect={onSelect}
              label="单卡占用构成"
            />
            <Table className="w-full max-w-[560px] min-w-0 border-collapse">
              <TableHeader>
                <TableRow className="text-muted-foreground border-border border-b text-[10px]">
                  <TableHead className="py-1.5 text-left font-semibold">项目</TableHead>
                  <TableHead className="py-1.5 text-right font-semibold">单卡</TableHead>
                  <TableHead className="w-14 py-1.5 pl-2 text-right font-semibold">占比</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row, index) => {
                  const open = row.children.length > 0 && !collapsed.includes(row.key);
                  const active = selected === row.key;
                  return [
                    <TableRow key={row.key} className="border-border/60 border-b">
                      <TableCell className="py-2">
                        <div className="flex items-start gap-1.5">
                          {row.children.length > 0 ? (
                            <button
                              type="button"
                              onClick={() => toggle(row.key)}
                              aria-expanded={open}
                              aria-label={(open ? "收起" : "展开") + row.label + "的二级构成"}
                              className="text-muted-foreground hover:text-foreground focus-windows mt-0.5 rounded p-0.5"
                            >
                              <svg
                                width="9"
                                height="9"
                                viewBox="0 0 10 10"
                                aria-hidden="true"
                                style={{ transform: open ? "rotate(90deg)" : undefined }}
                              >
                                <path
                                  d="M3.6 1.8 7 5l-3.4 3.2"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="1.4"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                />
                              </svg>
                            </button>
                          ) : (
                            <span className="mt-0.5 block size-[13px]" aria-hidden="true" />
                          )}
                          <button
                            type="button"
                            onClick={() => onSelect(row.key)}
                            aria-pressed={active}
                            className={
                              (active ? "bg-muted/60 " : "hover:bg-muted/40 ") +
                              "focus-windows -mx-1 min-w-0 flex-1 rounded px-1 text-left"
                            }
                          >
                            <span className="flex items-center gap-2 text-[13px]">
                              <i
                                aria-hidden="true"
                                className="size-2 rounded-sm"
                                style={{ background: segmentTint(index) }}
                              />
                              {row.label}
                            </span>
                            <span className="text-muted-foreground block pl-4 text-[10.5px]">{row.detail}</span>
                          </button>
                        </div>
                      </TableCell>
                      <TableCell className="w-24 py-2 text-right font-mono text-[12.5px] tabular-nums">
                        {gb(row.bytes)} GiB
                      </TableCell>
                      <TableCell className="text-muted-foreground w-14 py-2 pl-2 text-right text-[11px] tabular-nums">
                        {estimate.total > 0 ? ((row.bytes / estimate.total) * 100).toFixed(1) : "0.0"}%
                      </TableCell>
                    </TableRow>,
                    ...(open
                      ? row.children.map((child) => {
                          const childActive = selected === child.key;
                          return (
                            <TableRow key={child.key} className="border-border/40 border-b last:border-0">
                              <TableCell className="py-1.5 pl-6">
                                <button
                                  type="button"
                                  onClick={() => onSelect(child.key)}
                                  aria-pressed={childActive}
                                  className={
                                    (childActive ? "bg-muted/60 " : "hover:bg-muted/40 ") +
                                    "focus-windows -mx-1 w-full rounded px-1 text-left"
                                  }
                                >
                                  <span className="flex items-baseline gap-2 text-[12px]">
                                    <span
                                      aria-hidden="true"
                                      className="border-border mt-[5px] block size-1.5 rounded-full border"
                                    />
                                    <span className="min-w-0 truncate">{child.label}</span>
                                    {child.detail && (
                                      <span className="text-muted-foreground truncate text-[10.5px]">
                                        {child.detail}
                                      </span>
                                    )}
                                  </span>
                                </button>
                              </TableCell>
                              <TableCell className="text-muted-foreground w-24 py-1.5 text-right font-mono text-[11.5px] tabular-nums">
                                {gb(child.bytes)} GiB
                              </TableCell>
                              <TableCell className="text-muted-foreground w-14 py-1.5 pl-2 text-right text-[10.5px] tabular-nums">
                                {estimate.total > 0 ? ((child.bytes / estimate.total) * 100).toFixed(1) : "0.0"}%
                              </TableCell>
                            </TableRow>
                          );
                        })
                      : []),
                  ];
                })}
              </TableBody>
            </Table>
          </div>
        </section>

        <section className="bg-card border-border/70 rounded-lg border px-4 py-3">
          {sweepRows.length > 1 ? (
            <>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="flex items-center gap-3">
                  <h2 className="text-[12.5px] font-semibold">合计随上下文变化</h2>
                  <span className="text-muted-foreground inline-flex items-center gap-3 text-[10.5px]">
                    {["权重", "KV 缓存", "运行时开销"].map((label, index) => (
                      <span key={label} className="inline-flex items-center gap-1">
                        <i
                          aria-hidden="true"
                          className="size-2 rounded-sm"
                          style={{ background: segmentTint(index) }}
                        />
                        {label}
                      </span>
                    ))}
                  </span>
                </div>
                {kvStep !== null && (
                  <span className="text-muted-foreground text-[10.5px]">
                    从 {groupDigits(sweep!.points[0].tokens)} 到{" "}
                    {groupDigits(sweep!.points[sweep!.points.length - 1].tokens)} tokens 增加{" "}
                    <b className="text-foreground font-mono">+{kvStep.toFixed(2)} GiB</b>
                  </span>
                )}
              </div>
              <div className="mt-2 h-[220px] min-h-0">
                <CartesianChart
                  data={sweepRows}
                  height={220}
                  ariaLabel="合计随上下文变化"
                  x={{
                    key: "tokens",
                    numeric: true,
                    label: "上下文",
                    domain: [0, spanTokens],
                    ticks: [0, 0.25, 0.5, 0.75, 1].map((ratio) => Math.round(spanTokens * ratio)),
                    format: (value: number) => (value >= 1024 ? Math.round(value / 1024) + "K" : String(value)),
                  }}
                  y={{ label: "GiB", format: (value: number) => value.toFixed(0) }}
                  series={[
                    {
                      key: "weights",
                      label: "权重",
                      kind: "area",
                      stack: "total",
                      color: segmentTint(0),
                      fillOpacity: 0.95,
                    },
                    {
                      key: "kv",
                      label: "KV 缓存",
                      kind: "area",
                      stack: "total",
                      color: segmentTint(1),
                      fillOpacity: 0.95,
                    },
                    {
                      key: "overhead",
                      label: "运行时开销",
                      kind: "area",
                      stack: "total",
                      color: segmentTint(2),
                      fillOpacity: 0.95,
                    },
                  ]}
                  references={[
                    ...(capacityGib ? [{ y: capacityGib, label: capacityGib.toFixed(0) + " GiB 显存" }] : []),
                    ...(spanTokens > 0 && estimate.contextLength < spanTokens * 0.96
                      ? [{ x: estimate.contextLength, label: "当前" }]
                      : []),
                  ]}
                  formatLabel={(value) => "上下文 " + Number(value).toLocaleString()}
                  formatValue={(value) => (typeof value === "number" ? value.toFixed(2) + " GiB" : "—")}
                />
              </div>
            </>
          ) : (
            <p className="text-muted-foreground text-xs">这个仓库没有可用的上下文档位，曲线未生成。</p>
          )}
        </section>
      </div>

      {estimate.warnings.length > 0 && (
        <Alert variant="warning">
          <AlertDescription>
            <ul className="space-y-1">
              {estimate.warnings.map((warning) => (
                <li key={warning} className="flex gap-2 text-xs">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                  <span>{warning}</span>
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}

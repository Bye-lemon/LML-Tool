import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { useRef, useState, type ReactNode } from "react";
import { Expand, Download, RotateCcw, ZoomIn, ZoomOut, ChevronLeft, ChevronRight } from "@/components/ui/fluent-icons";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { HelpTooltip } from "@/components/ui/tooltip";
import { DataGridScrollRegion } from "@/components/ui/data-grid";
import { useNavigationButtonFocus } from "@/hooks/useNavigationButtonFocus";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogBody,
  DialogDescription,
} from "@/components/ui/dialog";
import { exportVectorText } from "@/lib/nlp-vector-lab";

import "./analysis-workspace.css";

/** The owner retains analysis state; only the viewport moves into the dialog. */
export function ChartWorkbenchFrame({
  title,
  help,
  children,
  onExpandedChange,
}: {
  title: string;
  help: string;
  children: (expanded: boolean) => ReactNode;
  onExpandedChange?: (expanded: boolean) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [inlineHeight, setInlineHeight] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const dialogHeading = useRef<HTMLHeadingElement>(null);
  const inlineView = useRef<HTMLDivElement>(null);
  function change(value: boolean) {
    if (value) setInlineHeight(inlineView.current?.getBoundingClientRect().height ?? 0);
    setExpanded(value);
    onExpandedChange?.(value);
  }
  return (
    <section className="chart-panel bg-card min-w-0 space-y-3 rounded-md border p-3" aria-label={title}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold">{title}</h3>
          <HelpTooltip label={`${title}说明`}>
            <span className="whitespace-pre-line">{help}</span>
          </HelpTooltip>
        </div>
        <Button ref={trigger} size="sm" variant="outline" aria-label={`展开${title}`} onClick={() => change(true)}>
          <Expand className="size-3.5" />
          展开分析
        </Button>
      </div>
      <div ref={inlineView} aria-hidden={expanded || undefined} style={expanded ? { height: inlineHeight } : undefined}>
        {!expanded && children(false)}
      </div>
      <Dialog open={expanded} onOpenChange={change}>
        <DialogContent
          size="workspace"
          className="chart-panel h-[calc(100dvh-3rem)] max-w-[calc(100vw-3rem)] p-4 sm:p-6"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            dialogHeading.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            trigger.current?.focus();
          }}
        >
          <DialogHeader>
            <div className="flex items-center gap-2">
              <DialogTitle ref={dialogHeading} tabIndex={-1}>
                {title}
              </DialogTitle>
              <HelpTooltip label={`${title}说明`}>
                <span className="whitespace-pre-line">{help}</span>
              </HelpTooltip>
            </div>
            <DialogDescription className="sr-only">{help}</DialogDescription>
          </DialogHeader>
          <DialogBody>{expanded && children(true)}</DialogBody>
        </DialogContent>
      </Dialog>
    </section>
  );
}

export type ChartColumn<T> = {
  key: keyof T & string;
  label: string;
  series?: boolean;
  color?: string;
  format?: (value: unknown) => string;
};
export function chartCsv<T extends object>(rows: T[], columns: ChartColumn<T>[]) {
  const cell = (value: unknown) => {
    let text = value == null ? "" : String(value);
    if (typeof value !== "number" && /^[=+\-@\t\r]/u.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  return (
    "\uFEFF" +
    [
      columns.map((c) => cell(c.label)).join(","),
      ...rows.map((row) => columns.map((c) => cell(row[c.key])).join(",")),
    ].join("\r\n")
  );
}

export function ChartWorkbench<T extends object>({
  title,
  help,
  data,
  columns,
  children,
  onSelect,
  inspectContent,
  controls,
  selectedIndex,
}: {
  title: string;
  help: string;
  data: T[];
  columns: ChartColumn<T>[];
  children: (context: {
    data: T[];
    inspect: (index: number | string | null) => void;
    hidden: Set<string>;
  }) => ReactNode;
  onSelect?: (index: number) => void;
  inspectContent?: (index: number) => ReactNode;
  controls?: ReactNode;
  selectedIndex?: number;
}) {
  const { previousRef, nextRef, navigate } = useNavigationButtonFocus();
  const [range, setRange] = useState<[number, number] | null>(null);
  const [internalSelected, setSelected] = useState<number | null>(null);
  const selected = selectedIndex ?? internalSelected;
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [table, setTable] = useState(false);
  const [page, setPage] = useState(0);
  const last = Math.max(0, data.length - 1);
  const start = Math.min(range?.[0] ?? 0, last),
    end = Math.max(start, Math.min(range?.[1] ?? last, last));
  const shown = data.slice(start, end + 1);
  const row = selected == null ? undefined : data[selected];
  const value = (item: T, column: ChartColumn<T>) =>
    column.format ? column.format(item[column.key]) : String(item[column.key] ?? "—");
  function choose(index: number) {
    setSelected(index);
    onSelect?.(index);
  }
  function resize(factor: number) {
    const size = Math.max(1, Math.min(data.length, Math.round(shown.length * factor)));
    const anchor = selected != null && selected >= start && selected <= end ? selected : (start + end) / 2;
    const next = Math.max(0, Math.min(data.length - size, Math.round(anchor - (size - 1) / 2)));
    setRange([next, next + size - 1]);
    setPage(0);
  }
  function pan(direction: number) {
    const next = Math.max(
      0,
      Math.min(data.length - shown.length, start + direction * Math.max(1, Math.floor(shown.length / 3))),
    );
    setRange([next, next + shown.length - 1]);
    setPage(0);
  }
  return (
    <ChartWorkbenchFrame title={title} help={help}>
      {(expanded) => (
        <div className="space-y-3">
          {controls}
          <div className="flex flex-wrap items-center gap-1.5" role="toolbar" aria-label={`${title}工具栏`}>
            <Button
              size="sm"
              variant="outline"
              aria-label={`放大${title}区间`}
              disabled={shown.length <= 1}
              onClick={() => resize(0.5)}
            >
              <ZoomIn className="size-3.5" />
              放大
            </Button>
            <Button
              size="sm"
              variant="outline"
              aria-label={`缩小${title}区间`}
              disabled={shown.length >= data.length}
              onClick={() => resize(2)}
            >
              <ZoomOut className="size-3.5" />
              缩小
            </Button>
            <Button
              size="icon"
              className="size-8"
              variant="ghost"
              aria-label="前移区间"
              disabled={!start}
              onClick={() => pan(-1)}
            >
              <ChevronLeft className="size-4" />
            </Button>
            <Button
              size="icon"
              className="size-8"
              variant="ghost"
              aria-label="后移区间"
              disabled={end >= last}
              onClick={() => pan(1)}
            >
              <ChevronRight className="size-4" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setRange(null);
                setSelected(null);
                setHidden(new Set());
                setPage(0);
              }}
            >
              <RotateCcw className="size-3.5" />
              重置
            </Button>
            <Button
              size="sm"
              variant={table ? "secondary" : "ghost"}
              aria-pressed={table}
              onClick={() => setTable((v) => !v)}
            >
              数据表
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={!data.length}
              onClick={() =>
                exportVectorText(chartCsv(shown, columns), `${title}-当前区间.csv`, "text/csv;charset=utf-8")
              }
            >
              <Download className="size-3.5" />
              导出区间
            </Button>
          </div>
          <div className={expanded ? "chart-expanded-layout grid min-w-0 gap-4" : "space-y-2"}>
            <div className="min-w-0 space-y-3">
              <div className={expanded ? "h-[max(320px,62dvh)] min-w-0" : "h-60 min-w-0"} aria-label={`${title}绘图区`}>
                {data.length ? (
                  children({
                    data: shown,
                    hidden,
                    inspect: (value) => {
                      const index = typeof value === "string" && value.trim() ? Number(value) : value;
                      if (typeof index === "number" && Number.isInteger(index) && index >= 0 && index < shown.length)
                        choose(start + index);
                    },
                  })
                ) : (
                  <p className="text-muted-foreground p-8 text-sm">当前分析没有可绘制的数据。</p>
                )}
              </div>
              {data.length > 1 && (
                <div className="grid grid-cols-2 gap-3 rounded-lg border p-2">
                  <label className="min-w-0 text-xs">
                    区间起点 · {start + 1}
                    <input
                      className="mt-2 block w-full accent-[var(--primary)]"
                      type="range"
                      aria-label={`${title}区间起点`}
                      min={0}
                      max={last}
                      value={start}
                      onChange={(e) => {
                        setRange([Math.min(Number(e.target.value), end), end]);
                        setPage(0);
                      }}
                    />
                  </label>
                  <label className="min-w-0 text-xs">
                    区间终点 · {end + 1}
                    <input
                      className="mt-2 block w-full accent-[var(--primary)]"
                      type="range"
                      aria-label={`${title}区间终点`}
                      min={0}
                      max={last}
                      value={end}
                      onChange={(e) => {
                        setRange([start, Math.max(start, Number(e.target.value))]);
                        setPage(0);
                      }}
                    />
                  </label>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {columns
                  .filter((c) => c.series)
                  .map((c, index) => (
                    <Button
                      key={c.key}
                      size="sm"
                      variant={hidden.has(c.key) ? "outline" : "secondary"}
                      aria-pressed={!hidden.has(c.key)}
                      onClick={() =>
                        setHidden((previous) => {
                          const next = new Set(previous);
                          if (next.has(c.key)) next.delete(c.key);
                          else next.add(c.key);
                          return next;
                        })
                      }
                    >
                      <span
                        aria-hidden="true"
                        className={`size-2 rounded-full ${hidden.has(c.key) ? "opacity-30" : ""}`}
                        style={{ background: c.color ?? `var(--chart-${(index % 5) + 1})` }}
                      />
                      {c.label}
                    </Button>
                  ))}
                <span role="status" className="text-muted-foreground text-xs">
                  显示 {data.length ? start + 1 : 0}–{data.length ? end + 1 : 0} / {data.length} 项
                </span>
              </div>
            </div>
            <aside className="bg-muted/20 min-w-0 space-y-3 rounded-lg border p-3" aria-label={`${title}数据检查器`}>
              <h4 className="text-xs font-medium">固定数据明细</h4>
              <label className="flex items-center gap-2 text-xs">
                数据项
                <NativeSelect
                  className="bg-background min-w-0 flex-1 rounded border p-1.5"
                  aria-label={`${title}检查数据项`}
                  value={selected ?? ""}
                  onChange={(e) => (e.target.value === "" ? setSelected(null) : choose(Number(e.target.value)))}
                >
                  {selectedIndex === undefined && <NativeSelectOption value="">点击图中数据或选择</NativeSelectOption>}
                  {row && selected != null && (selected < start || selected > end) && (
                    <NativeSelectOption value={selected}>
                      固定项 {selected + 1} · {value(row, columns[0])}（区间外）
                    </NativeSelectOption>
                  )}
                  {shown.map((item, index) => (
                    <NativeSelectOption key={start + index} value={start + index}>
                      {start + index + 1} · {value(item, columns[0])}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </label>
              {row ? (
                <dl className="space-y-2 text-xs">
                  {columns.map((c) => (
                    <div key={c.key} className="flex justify-between gap-3">
                      <dt className="text-muted-foreground">{c.label}</dt>
                      <dd className="max-w-[65%] text-right font-mono break-words tabular-nums">{value(row, c)}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                expanded && (
                  <p className="text-muted-foreground text-xs">
                    点击数据点固定数值；缩放以当前选中项为中心。导出保留当前区间内的全部数据列。
                  </p>
                )
              )}
              {selected != null && (selected < start || selected > end) && (
                <p role="status" className="text-xs">
                  固定项位于当前显示区间外。
                </p>
              )}
              {selected != null && inspectContent?.(selected)}
            </aside>
          </div>
          {table && (
            <div className="space-y-2 rounded-lg border p-2">
              <DataGridScrollRegion
                label={`${title}数据表，可横向和纵向滚动`}
                className="max-h-72 rounded-md border"
                focusable={shown.length > 0}
              >
                <DataGridRecords
                  className="w-full text-left text-xs"
                  aria-label={`${title}数据表`}
                  unwrapped
                  records={shown.slice(page * 50, page * 50 + 50).map((item, index) => {
                    return {
                      id: String(index),
                      cells: [
                        <th scope="row" className="p-2 text-left font-normal">
                          <Button
                            size="sm"
                            variant={selected === start + page * 50 + index ? "secondary" : "ghost"}
                            onClick={() => choose(start + page * 50 + index)}
                          >
                            第 {start + page * 50 + index + 1} 项
                          </Button>
                        </th>,
                        ...columns.map((c) => (
                          <td key={c.key} className="p-2 tabular-nums">
                            {value(item, c)}
                          </td>
                        )),
                      ],
                      renderRow: (__gridCells: DataGridRowContent) => <tr className="border-t">{__gridCells}</tr>,
                    };
                  })}
                  header={
                    <>
                      <thead className="fluent-toolbar sticky top-0">
                        <tr>
                          <th scope="col" className="p-2">
                            检查
                          </th>
                          {columns.map((c) => (
                            <th key={c.key} scope="col" className="p-2">
                              {c.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                    </>
                  }
                />
              </DataGridScrollRegion>
              {shown.length > 50 && (
                <div className="flex items-center gap-2 text-xs">
                  <Button
                    ref={previousRef}
                    size="sm"
                    variant="outline"
                    disabled={page === 0}
                    onClick={(e) => navigate("previous", e.currentTarget, () => setPage((v) => v - 1))}
                  >
                    上一页
                  </Button>
                  {page + 1} / {Math.ceil(shown.length / 50)}
                  <Button
                    ref={nextRef}
                    size="sm"
                    variant="outline"
                    disabled={(page + 1) * 50 >= shown.length}
                    onClick={(e) => navigate("next", e.currentTarget, () => setPage((v) => v + 1))}
                  >
                    下一页
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </ChartWorkbenchFrame>
  );
}

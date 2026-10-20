import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- Scrollable result regions are focusable so keyboard users can scroll. */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  ArrowDown,
  ArrowUp,
  Braces,
  ChevronLeft,
  ChevronRight,
  Copy,
  Database,
  Download,
  FileSearch,
  HardDrive,
  Image as ImageIcon,
  AudioLines,
  Rows3,
  Search,
  Table2,
} from "lucide-react";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { useNavigationButtonFocus } from "@/hooks/useNavigationButtonFocus";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { downloadBlob } from "@/lib/browser-download";
import { cn } from "@/lib/utils";
import {
  createSqlSchema,
  formatBytes,
  formatCell,
  parquetColumns,
  parquetMediaValue,
  stringifyParquetMetadata,
  type ParquetColumnInfo,
  type ParquetMediaValue,
} from "@/lib/parquet-viewer";
import type { FileMetaData } from "hyparquet";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type LoadedFile = {
  file: File;
  name: string;
  size: number;
  metadata: FileMetaData;
  buffer: { byteLength: number; slice: (start: number, end?: number) => Promise<ArrayBuffer> };
};
type Row = Record<string, unknown>;
const PAGE_SIZE = 100;
const READ_LIMIT = 5000;
const DEFAULT_SQL = ["SELECT *", "FROM parquet_data", "LIMIT 100;"].join(String.fromCharCode(10));

function rowValue(row: Row, column: string): unknown {
  if (Object.hasOwn(row, column)) return row[column];
  return column.split(".").reduce<unknown>((value, part) => {
    if (!value || typeof value !== "object") return undefined;
    return (value as Record<string, unknown>)[part];
  }, row);
}

function Stat({ label, value, icon: Icon }: { label: string; value: string; icon: typeof Database }) {
  return (
    <div className="bg-background/55 min-w-0 rounded-md border px-3 py-2.5">
      <div className="text-muted-foreground flex items-center gap-1.5 text-xs">
        <Icon className="size-3.5" />
        {label}
      </div>
      <div className="mt-1 truncate text-sm font-semibold tabular-nums" title={value}>
        {value}
      </div>
    </div>
  );
}

function csvValue(value: unknown): string {
  if (value == null) return "";
  const text = formatCell(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function MediaPreview({ media, fileName, url }: { media: ParquetMediaValue; fileName: string; url: string }) {
  return (
    <DialogContent size="large" className="max-h-[calc(100dvh-2rem)]">
      <DialogHeader>
        <DialogTitle>{fileName}</DialogTitle>
        <DialogDescription>
          {media.kind === "image" ? "图片" : "音频"} · {media.mime} · {formatBytes(media.bytes.byteLength)}
        </DialogDescription>
      </DialogHeader>
      {url && media.kind === "image" ? (
        <div className="bg-muted/30 grid min-h-48 flex-1 place-items-center overflow-auto rounded-md border p-2">
          <img src={url} alt={fileName} className="max-h-[65dvh] max-w-full object-contain" />
        </div>
      ) : url ? (
        <div className="bg-muted/30 flex min-h-48 flex-1 flex-col items-center justify-center gap-4 rounded-md border p-6">
          <AudioLines className="text-muted-foreground size-12" />
          <audio controls preload="metadata" src={url} className="w-full max-w-2xl" aria-label={`播放 ${fileName}`}>
            <track kind="captions" src="data:text/vtt;charset=utf-8,WEBVTT" srcLang="zh-CN" label="无字幕" />
          </audio>
        </div>
      ) : null}
      <DialogFooter>
        <Button
          variant="outline"
          onClick={() => void downloadBlob(new Blob([Uint8Array.from(media.bytes)], { type: media.mime }), fileName)}
        >
          <Download className="mr-1.5 size-4" />
          导出原始媒体
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

export default function ParquetViewerPage() {
  const { previousRef, nextRef, navigate } = useNavigationButtonFocus();
  const [loaded, setLoaded] = useState<LoadedFile | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [activeTab, setActiveTab] = useState<"rows" | "structure" | "sql">("rows");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ column: string; desc: boolean } | null>(null);
  const [page, setPage] = useState(0);
  const [selectedGroup, setSelectedGroup] = useState(0);
  const [selectedColumn, setSelectedColumn] = useState("");
  const [notice, setNotice] = useState("");
  const noticeTimer = useRef<number | null>(null);
  const [mediaPreview, setMediaPreview] = useState<{ media: ParquetMediaValue; fileName: string; url: string } | null>(
    null,
  );
  const [sql, setSql] = useState(DEFAULT_SQL);
  const [sqlBusy, setSqlBusy] = useState(false);
  const [sqlError, setSqlError] = useState("");
  const [sqlResult, setSqlResult] = useState<import("@/lib/parquet-sql").ParquetSqlResult | null>(null);

  useEffect(() => {
    const url = mediaPreview?.url;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [mediaPreview?.url]);

  useEffect(
    () => () => {
      if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current);
    },
    [],
  );

  function showNotice(message: string) {
    if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current);
    setNotice(message);
    noticeTimer.current = window.setTimeout(() => {
      setNotice("");
      noticeTimer.current = null;
    }, 2200);
  }

  function previewMedia(media: ParquetMediaValue, fileName: string) {
    const url = URL.createObjectURL(new Blob([Uint8Array.from(media.bytes)], { type: media.mime }));
    setMediaPreview({ media, fileName, url });
  }

  const metadata = loaded?.metadata;
  const columns = useMemo(() => (metadata ? parquetColumns(metadata) : []), [metadata]);
  const totalRows = metadata ? Number(metadata.num_rows) : 0;
  const rowGroups = metadata?.row_groups ?? [];
  const compressed = columns.reduce((sum, col) => sum + col.compressed, 0);
  const uncompressed = columns.reduce((sum, col) => sum + col.uncompressed, 0);

  async function readRows(source: LoadedFile, count = READ_LIMIT) {
    const [{ parquetReadObjects }, { compressors }] = await Promise.all([
      import("hyparquet"),
      import("hyparquet-compressors"),
    ]);
    const decoded = await parquetReadObjects({
      file: source.buffer,
      metadata: source.metadata,
      compressors,
      rowEnd: Math.min(Number(source.metadata.num_rows), count),
    });
    setRows(decoded as Row[]);
  }

  async function openFile(file: File) {
    setError("");
    setNotice("");
    setLoading(true);
    setLoaded(null);
    setRows([]);
    setQuery("");
    setPage(0);
    setSort(null);
    setSqlError("");
    setSqlResult(null);
    setSql(DEFAULT_SQL);
    try {
      if (!file.name.toLowerCase().endsWith(".parquet")) throw new Error("请选择 .parquet 文件。");
      if (file.size < 12) throw new Error("文件太小，无法包含有效的 Parquet 页脚。");
      if (file.size > 2 * 1024 * 1024 * 1024) throw new Error("当前单文件上限为 2 GiB。");
      const buffer = {
        byteLength: file.size,
        slice: (start: number, end?: number) => file.slice(start, end).arrayBuffer(),
      };
      const { parquetMetadataAsync } = await import("hyparquet");
      const bytes = new Uint8Array(await file.slice(0, 4).arrayBuffer());
      if (String.fromCharCode(...bytes) !== "PAR1") throw new Error("文件头不符合 Parquet 格式（缺少 PAR1 标记）。");
      const parsed = await parquetMetadataAsync(buffer);
      const candidate = { file, name: file.name, size: file.size, metadata: parsed, buffer };
      setLoaded(candidate);
      await readRows(candidate);
    } catch (cause) {
      setLoaded(null);
      setRows([]);
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }

  async function runSql() {
    if (!loaded) return;
    setSqlBusy(true);
    setSqlError("");
    setSqlResult(null);
    try {
      const { executeParquetSql } = await import("@/lib/parquet-sql");
      setSqlResult(await executeParquetSql(loaded.file, sql));
    } catch (cause) {
      setSqlError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSqlBusy(false);
    }
  }

  const filteredRows = useMemo(() => {
    let result = rows.map((row, index) => ({ row, index }));
    const needle = query.trim().toLocaleLowerCase();
    if (needle)
      result = result.filter(({ row }) =>
        Object.values(row).some((value) => formatCell(value).toLocaleLowerCase().includes(needle)),
      );
    if (sort) {
      result.sort((a, b) => {
        const left = rowValue(a.row, sort.column);
        const right = rowValue(b.row, sort.column);
        const cmp =
          left == null
            ? right == null
              ? 0
              : -1
            : right == null
              ? 1
              : typeof left === "number" && typeof right === "number"
                ? left - right
                : formatCell(left).localeCompare(formatCell(right), undefined, { numeric: true, sensitivity: "base" });
        return sort.desc ? -cmp : cmp;
      });
    }
    return result;
  }, [rows, query, sort]);
  const pageRows = filteredRows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  async function copySql() {
    if (!metadata || !loaded) return;
    await navigator.clipboard.writeText(createSqlSchema(metadata, loaded.name));
    showNotice("SQL Schema 已复制");
  }

  async function exportCsv() {
    if (!loaded || !filteredRows.length) return;
    const fields = columns.map((column) => column.name);
    const csv = [
      fields.map(csvValue).join(","),
      ...filteredRows.map(({ row }) => fields.map((field) => csvValue(rowValue(row, field))).join(",")),
    ].join("\r\n");
    const truncated =
      totalRows > rows.length
        ? `（当前导出 ${filteredRows.length} 行；仅载入前 ${rows.length} / ${totalRows} 行）`
        : `（${filteredRows.length} 行）`;
    await downloadBlob(
      new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }),
      `${loaded.name.replace(/\.parquet$/i, "")}.csv`,
    );
    showNotice(`已导出当前已载入且筛选后的记录 ${truncated}`);
  }

  function showGroup(groupIndex: number) {
    setSelectedGroup(groupIndex);
    setActiveTab("structure");
    setSelectedColumn("");
  }

  function handleViewTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    const currentIndex = tabs.indexOf(event.target as HTMLButtonElement);
    if (currentIndex < 0) return;

    let nextIndex: number;
    switch (event.key) {
      case "ArrowRight":
        nextIndex = (currentIndex + 1) % tabs.length;
        break;
      case "ArrowLeft":
        nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
        break;
      case "Home":
        nextIndex = 0;
        break;
      case "End":
        nextIndex = tabs.length - 1;
        break;
      default:
        return;
    }

    event.preventDefault();
    tabs[nextIndex]?.focus();
    tabs[nextIndex]?.click();
  }

  function handleSelectionListKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const list = event.currentTarget.closest<HTMLDivElement>('[role="listbox"]');
    if (!list) return;
    const options = Array.from(list.querySelectorAll<HTMLElement>('[role="option"]'));
    const current = (event.target as HTMLElement).closest<HTMLElement>('[role="option"]');
    const currentIndex = options.indexOf(current!);
    if (currentIndex < 0) return;

    if (event.key === "Enter" || event.key === " " || event.code === "Space") {
      event.preventDefault();
      current?.click();
      return;
    }

    const horizontal = list.getAttribute("aria-orientation") === "horizontal";
    let nextIndex: number;
    if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = options.length - 1;
    else if ((horizontal && event.key === "ArrowRight") || (!horizontal && event.key === "ArrowDown"))
      nextIndex = Math.min(options.length - 1, currentIndex + 1);
    else if ((horizontal && event.key === "ArrowLeft") || (!horizontal && event.key === "ArrowUp"))
      nextIndex = Math.max(0, currentIndex - 1);
    else return;

    event.preventDefault();
    const next = options[nextIndex];
    if (next && next !== current) {
      next.focus();
      next.click();
    }
  }

  return (
    <PageShell wide className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead
        title="Parquet 查看器"
        help="本地读取文件页脚、Schema 和所选行数据；文件内容不会上传。大型文件仅按需读取少量行。"
      />
      {!loaded && (
        <section className="mx-auto w-full max-w-3xl py-8">
          <div className="mb-5 text-center">
            <div className="bg-primary/10 text-primary mx-auto mb-3 grid size-12 place-items-center rounded-xl">
              <FileSearch className="size-6" />
            </div>
            <h2 className="text-lg font-semibold">检查 Parquet 文件</h2>
            <p className="text-muted-foreground mt-1 text-sm">查看文件布局、列统计、row groups 与记录内容</p>
          </div>
          <FileDropzone
            label="选择 Parquet 文件"
            accept=".parquet"
            disabled={loading}
            onFiles={(files) => {
              if (files[0]) void openFile(files[0]);
            }}
            hint="支持本地 .parquet 文件；按需读取 Schema 和最多 5,000 行预览。"
          />
          {loading && (
            <div className="text-muted-foreground mt-4 flex items-center justify-center gap-2 text-sm">
              <Spinner className="size-4" />
              正在读取 Parquet 页脚与预览数据…
            </div>
          )}
          {error && (
            <div role="alert" className="bg-destructive/10 text-destructive mt-4 rounded-md p-3 text-sm">
              {error}
            </div>
          )}
        </section>
      )}
      {loaded && metadata && (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="bg-card/65 rounded-lg border p-3">
            <div className="mb-3 flex min-w-0 flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate font-semibold" title={loaded.name}>
                  {loaded.name}
                </div>
                <div className="text-muted-foreground mt-0.5 text-xs">
                  {metadata.created_by || "Parquet"} · 格式版本 {metadata.version}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => void copySql()}>
                  <Copy className="mr-1.5 size-4" />
                  复制 SQL Schema
                </Button>
                <Button variant="outline" size="sm" onClick={() => void exportCsv()} disabled={!filteredRows.length}>
                  <Download className="mr-1.5 size-4" />
                  导出 CSV
                </Button>
                <FileDropzone
                  label="打开其他文件"
                  accept=".parquet"
                  disabled={loading || sqlBusy}
                  variant="button"
                  onFiles={(files) => {
                    if (files[0]) void openFile(files[0]);
                  }}
                />{" "}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
              <Stat label="文件大小" value={formatBytes(loaded.size)} icon={HardDrive} />
              <Stat label="总行数" value={totalRows.toLocaleString()} icon={Rows3} />
              <Stat label="Row groups" value={rowGroups.length.toLocaleString()} icon={Database} />
              <Stat label="列数" value={columns.length.toLocaleString()} icon={Table2} />
              <Stat label="Footer" value={formatBytes(metadata.metadata_length)} icon={Braces} />
              <Stat
                label="压缩 / 解压"
                value={`${formatBytes(compressed)} / ${formatBytes(uncompressed)}`}
                icon={Download}
              />
            </div>
            <div className="bg-background/70 mt-3 rounded-md border p-2.5">
              <div className="text-muted-foreground mb-2 flex justify-between text-[11px]">
                <span>文件布局 · 点击 row group 查看列块</span>
                <span>{formatBytes(loaded.size)}</span>
              </div>
              <div
                className="bg-muted/30 flex h-8 min-w-0 overflow-hidden rounded-sm border"
                role="listbox"
                aria-label="Parquet 文件 row group 布局"
                aria-orientation="horizontal"
              >
                {rowGroups.map((group, index) => {
                  const width = Math.max(
                    0.4,
                    (Number(group.total_compressed_size ?? group.total_byte_size) / Math.max(1, compressed)) * 100,
                  );
                  return (
                    <div
                      key={index}
                      title={`Row group ${index} · ${Number(group.num_rows).toLocaleString()} 行 · ${formatBytes(group.total_compressed_size ?? group.total_byte_size)}`}
                      onClick={() => showGroup(index)}
                      className={cn(
                        "focus-windows border-background/80 h-full border-r transition-colors",
                        index === selectedGroup && "bg-primary/55",
                        index !== selectedGroup && "bg-primary/25 hover:bg-primary/40",
                      )}
                      style={{ width: `${width}%`, minWidth: `${Math.min(width, 1.2)}%` }}
                      aria-label={`查看 row group ${index}`}
                      role="option"
                      aria-selected={index === selectedGroup}
                      tabIndex={index === selectedGroup ? 0 : -1}
                      onKeyDown={handleSelectionListKeyDown}
                    />
                  );
                })}
                <div
                  className="bg-muted-foreground/40 h-full flex-1"
                  title={`Footer · ${formatBytes(metadata.metadata_length)}`}
                />
              </div>
              <div className="text-muted-foreground mt-1.5 flex justify-between text-[10px]">
                <span>PAR1 · 数据页与字典页</span>
                <span>Footer {formatBytes(metadata.metadata_length)} · PAR1</span>
              </div>
            </div>
          </div>

          <div className="bg-card/55 flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border">
            <div className="flex items-center gap-1 border-b px-2 pt-2">
              {/* eslint-disable-next-line jsx-a11y/interactive-supports-focus -- The active child tab is the single roving tab stop. */}
              <div
                role="tablist"
                aria-label="Parquet 数据视图"
                onKeyDown={handleViewTabKeyDown}
                className="flex items-center gap-1"
              >
                <button
                  id="parquet-tab-rows"
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "rows"}
                  aria-controls="parquet-view-panel"
                  tabIndex={activeTab === "rows" ? 0 : -1}
                  onClick={() => setActiveTab("rows")}
                  className={cn(
                    "rounded-t-md px-3 py-2 text-sm",
                    activeTab === "rows" ? "bg-background font-medium" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  数据预览
                </button>
                <button
                  id="parquet-tab-sql"
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "sql"}
                  aria-controls="parquet-view-panel"
                  tabIndex={activeTab === "sql" ? 0 : -1}
                  onClick={() => setActiveTab("sql")}
                  className={cn(
                    "rounded-t-md px-3 py-2 text-sm",
                    activeTab === "sql" ? "bg-background font-medium" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  SQL 查询
                </button>
                <button
                  id="parquet-tab-structure"
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "structure"}
                  aria-controls="parquet-view-panel"
                  tabIndex={activeTab === "structure" ? 0 : -1}
                  onClick={() => setActiveTab("structure")}
                  className={cn(
                    "rounded-t-md px-3 py-2 text-sm",
                    activeTab === "structure"
                      ? "bg-background font-medium"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  Schema 与 Row groups
                </button>
              </div>
              <div
                role="status"
                aria-live="polite"
                aria-atomic="true"
                className="text-muted-foreground ml-auto pr-2 text-xs"
              >
                {notice ||
                  (totalRows > rows.length
                    ? `预览载入 ${rows.length.toLocaleString()} / ${totalRows.toLocaleString()} 行`
                    : `已载入 ${rows.length.toLocaleString()} 行`)}
              </div>
            </div>
            {activeTab === "sql" ? (
              <div
                id="parquet-view-panel"
                role="tabpanel"
                aria-labelledby="parquet-tab-sql"
                tabIndex={0}
                className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-3"
              >
                <div className="flex min-h-44 flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold">DuckDB SQL</h3>
                      <p className="text-muted-foreground mt-0.5 text-xs">
                        表名 <code className="text-foreground">parquet_data</code> · 只读查询 · 单次最多显示 5,000 行
                      </p>
                    </div>
                    <Button onClick={() => void runSql()} disabled={sqlBusy}>
                      {sqlBusy ? <Spinner className="mr-1.5 size-4" /> : <Database className="mr-1.5 size-4" />}
                      {sqlBusy ? "执行中…" : "执行查询"}
                    </Button>
                  </div>
                  <Textarea
                    value={sql}
                    onChange={(event) => setSql(event.target.value)}
                    onKeyDown={(event) => {
                      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
                        event.preventDefault();
                        void runSql();
                      }
                    }}
                    className="min-h-36 flex-1 resize-y font-mono text-xs"
                    spellCheck={false}
                    aria-label="SQL 查询"
                  />
                </div>
                {sqlError && (
                  <div role="alert" className="bg-destructive/10 text-destructive rounded-md p-3 text-sm">
                    {sqlError}
                  </div>
                )}
                {sqlResult && (
                  <section className="flex max-h-[min(56dvh,38rem)] min-h-48 flex-1 flex-col overflow-hidden rounded-md border">
                    <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs">
                      <span role="status" aria-label="SQL 查询结果状态" aria-live="polite" aria-atomic="true">
                        {sqlResult.rows.length.toLocaleString()} 行 · {sqlResult.columns.length} 列 ·{" "}
                        {sqlResult.elapsedMs.toFixed(0)} ms{sqlResult.truncated ? " · 结果已截断至 5,000 行" : ""}
                      </span>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          const csv = [
                            sqlResult.columns.map(csvValue).join(","),
                            ...sqlResult.rows.map((row) =>
                              sqlResult.columns.map((column) => csvValue(rowValue(row, column))).join(","),
                            ),
                          ].join(String.fromCharCode(13, 10));
                          const basename = loaded.name.toLowerCase().endsWith(".parquet")
                            ? loaded.name.slice(0, -8)
                            : loaded.name;
                          void downloadBlob(
                            new Blob([String.fromCharCode(0xfeff), csv], { type: "text/csv;charset=utf-8" }),
                            `${basename}-query.csv`,
                          );
                        }}
                      >
                        <Download className="mr-1 size-3.5" />
                        导出查询结果
                      </Button>
                    </div>
                    <div
                      role="region"
                      aria-label="SQL 查询结果表格，可键盘滚动"
                      tabIndex={0}
                      className="focus-windows min-h-0 flex-1 overflow-auto"
                    >
                      <DataGridRecords
                        aria-label="SQL 查询结果"
                        className="w-full border-collapse text-left text-xs"
                        unwrapped
                        records={sqlResult.rows.map((row, index) => {
                          return {
                            id: String(index),
                            cells: [
                              ...sqlResult.columns.map((column) => {
                                const value = rowValue(row, column);
                                const media = parquetMediaValue(value, column);
                                return (
                                  <td key={column} className="max-w-96 border-b px-3 py-2 align-top">
                                    {media ? (
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        className="h-8 px-2"
                                        onClick={() => previewMedia(media, `${column}.${media.extension}`)}
                                      >
                                        {media.kind === "image" ? (
                                          <ImageIcon className="size-4" />
                                        ) : (
                                          <AudioLines className="size-4" />
                                        )}
                                        {media.kind === "image" ? "预览图片" : "播放音频"}
                                      </Button>
                                    ) : (
                                      <div className="line-clamp-3 break-all">{formatCell(value)}</div>
                                    )}
                                  </td>
                                );
                              }),
                            ],
                            renderRow: (__gridCells: DataGridRowContent) => (
                              <tr className="hover:bg-muted/35">{__gridCells}</tr>
                            ),
                          };
                        })}
                        header={
                          <>
                            <thead className="bg-muted/70 sticky top-0 z-10">
                              <tr>
                                {sqlResult.columns.map((column) => (
                                  <th key={column} scope="col" className="min-w-36 border-b px-3 py-2 font-medium">
                                    {column}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                          </>
                        }
                      />
                      {!sqlResult.rows.length && (
                        <div className="text-muted-foreground p-6 text-center text-sm">查询已完成，没有匹配记录。</div>
                      )}
                    </div>
                  </section>
                )}
              </div>
            ) : activeTab === "rows" ? (
              <div
                id="parquet-view-panel"
                role="tabpanel"
                aria-labelledby="parquet-tab-rows"
                className="flex min-h-0 flex-1 flex-col"
              >
                <div className="flex flex-wrap items-center gap-2 border-b p-2">
                  <div className="relative min-w-48 flex-1">
                    <Search className="text-muted-foreground absolute top-2.5 left-2.5 size-4" />
                    <Input
                      className="pl-8"
                      value={query}
                      onChange={(event) => {
                        setQuery(event.target.value);
                        setPage(0);
                      }}
                      placeholder="搜索已载入的行…"
                      aria-label="搜索已载入的行"
                    />
                  </div>
                  <Badge role="status" aria-live="polite" aria-atomic="true" variant="secondary">
                    {filteredRows.length.toLocaleString()} 条匹配
                  </Badge>
                </div>
                {loading ? (
                  <div className="text-muted-foreground flex min-h-48 items-center justify-center gap-2 text-sm">
                    <Spinner className="size-4" />
                    正在解码数据…
                  </div>
                ) : (
                  <div
                    role="region"
                    aria-label="Parquet 数据预览表格，可键盘滚动"
                    tabIndex={0}
                    className="focus-windows min-h-0 flex-1 overflow-auto"
                  >
                    <DataGridRecords
                      aria-label="Parquet 数据预览"
                      className="w-full border-collapse text-left text-xs"
                      unwrapped
                      records={pageRows.map(({ row, index }, __gridIndex) => {
                        return {
                          id: String(index),
                          cells: [
                            <th
                              scope="row"
                              className="bg-background/90 text-muted-foreground sticky left-0 border-b px-3 py-2 font-mono font-normal"
                            >
                              {index + 1}
                            </th>,
                            ...columns.map((column) => (
                              <td key={column.name} className="max-w-96 border-b px-3 py-2 align-top">
                                {(() => {
                                  const value = rowValue(row, column.name);
                                  const media = parquetMediaValue(value, column.name);
                                  return media ? (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-8 px-2"
                                      onClick={() => previewMedia(media, `${column.name}.${media.extension}`)}
                                    >
                                      {media.kind === "image" ? (
                                        <ImageIcon className="size-4" />
                                      ) : (
                                        <AudioLines className="size-4" />
                                      )}
                                      {media.kind === "image" ? "预览图片" : "播放音频"}
                                      <span className="text-muted-foreground">
                                        {formatBytes(media.bytes.byteLength)}
                                      </span>
                                    </Button>
                                  ) : (
                                    <div className="line-clamp-3 break-all" title={formatCell(value)}>
                                      {formatCell(value)}
                                    </div>
                                  );
                                })()}
                              </td>
                            )),
                          ],
                          renderRow: (__gridCells: DataGridRowContent) => (
                            <tr className="hover:bg-muted/35">{__gridCells}</tr>
                          ),
                        };
                      })}
                      header={
                        <>
                          <thead className="bg-muted/70 sticky top-0 z-10">
                            <tr>
                              <th
                                scope="col"
                                className="text-muted-foreground bg-muted/90 sticky left-0 z-20 border-b px-3 py-2 font-medium"
                              >
                                #
                              </th>
                              {columns.map((column) => (
                                <th
                                  key={column.name}
                                  scope="col"
                                  aria-sort={
                                    sort?.column === column.name ? (sort.desc ? "descending" : "ascending") : undefined
                                  }
                                  className="min-w-36 border-b px-3 py-2 font-medium"
                                >
                                  <button
                                    className="hover:text-primary inline-flex items-center gap-1"
                                    onClick={() => {
                                      setSort((old) =>
                                        old?.column === column.name
                                          ? { column: column.name, desc: !old.desc }
                                          : { column: column.name, desc: false },
                                      );
                                      setPage(0);
                                    }}
                                  >
                                    {column.name}
                                    {sort?.column === column.name &&
                                      (sort.desc ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />)}
                                  </button>
                                  <div className="text-muted-foreground mt-1 font-normal">
                                    {column.logicalType || column.type}
                                  </div>
                                </th>
                              ))}
                            </tr>
                          </thead>
                        </>
                      }
                    />
                    {!pageRows.length && (
                      <div className="text-muted-foreground p-8 text-center text-sm">没有匹配记录</div>
                    )}
                  </div>
                )}
                <div className="flex items-center justify-between border-t px-3 py-2">
                  <span className="text-muted-foreground text-xs">
                    第 {filteredRows.length ? page * PAGE_SIZE + 1 : 0}–
                    {Math.min((page + 1) * PAGE_SIZE, filteredRows.length)} 条，共{" "}
                    {filteredRows.length.toLocaleString()} 条匹配
                  </span>
                  <div className="flex items-center gap-1">
                    <Button
                      aria-label="上一页"
                      ref={previousRef}
                      variant="outline"
                      size="icon"
                      disabled={page === 0}
                      onClick={(e) =>
                        navigate("previous", e.currentTarget, () => setPage((current) => Math.max(0, current - 1)))
                      }
                    >
                      <ChevronLeft />
                    </Button>
                    <span className="min-w-16 text-center text-xs">
                      {page + 1} / {Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE))}
                    </span>
                    <Button
                      aria-label="下一页"
                      ref={nextRef}
                      variant="outline"
                      size="icon"
                      disabled={(page + 1) * PAGE_SIZE >= filteredRows.length}
                      onClick={(e) => navigate("next", e.currentTarget, () => setPage((current) => current + 1))}
                    >
                      <ChevronRight />
                    </Button>
                  </div>
                </div>
              </div>
            ) : (
              <div
                id="parquet-view-panel"
                role="tabpanel"
                aria-labelledby="parquet-tab-structure"
                className="grid min-h-0 flex-1 gap-3 overflow-auto p-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]"
              >
                <section className="bg-background/70 min-w-0 overflow-hidden rounded-md border">
                  <div className="flex items-center justify-between border-b px-3 py-2">
                    <h3 className="text-sm font-semibold">Schema · {columns.length} 列</h3>
                    <span className="text-muted-foreground text-xs">点选列可在右侧查看统计</span>
                  </div>
                  <div
                    className="max-h-[min(56vh,38rem)] overflow-auto font-mono text-xs"
                    role="listbox"
                    aria-label="Parquet Schema 列"
                  >
                    {columns.map((column, index) => (
                      <div
                        key={column.name}
                        onClick={() => setSelectedColumn(column.name)}
                        role="option"
                        aria-selected={selectedColumn === column.name}
                        tabIndex={selectedColumn === column.name || (!selectedColumn && index === 0) ? 0 : -1}
                        onKeyDown={handleSelectionListKeyDown}
                        className={cn(
                          "focus-windows hover:bg-muted/45 grid w-full grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-2 border-b px-3 py-2 text-left",
                          selectedColumn === column.name && "bg-primary/10",
                        )}
                      >
                        <span className="text-muted-foreground text-right">{index + 1}</span>
                        <span className="min-w-0">
                          <span className="block truncate">
                            {column.nullable ? "optional" : "required"} {column.type.toLowerCase()}{" "}
                            <b className="text-foreground">{column.name}</b>
                            {column.logicalType && (
                              <span className="text-muted-foreground"> ({column.logicalType})</span>
                            )}
                          </span>
                          <span className="text-muted-foreground mt-1 block text-[10px]">
                            {column.chunks} chunks · {column.nulls.toLocaleString()} nulls
                          </span>
                        </span>
                        <span className="text-muted-foreground">{formatBytes(column.compressed)}</span>
                      </div>
                    ))}
                  </div>
                </section>
                <section className="bg-background/70 min-w-0 overflow-hidden rounded-md border">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
                    <h3 className="text-sm font-semibold">Row groups · {rowGroups.length}</h3>
                    <span className="text-muted-foreground text-xs">选择组查看范围、列块与统计</span>
                  </div>
                  <div className="max-h-[min(56vh,38rem)] overflow-auto" role="listbox" aria-label="Parquet Row groups">
                    {rowGroups.map((group, index) => (
                      <div
                        key={index}
                        onClick={() => setSelectedGroup(index)}
                        role="option"
                        aria-selected={selectedGroup === index}
                        tabIndex={selectedGroup === index ? 0 : -1}
                        onKeyDown={handleSelectionListKeyDown}
                        className={cn(
                          "focus-windows hover:bg-muted/45 grid w-full grid-cols-[2.5rem_minmax(0,1fr)_5rem] items-center gap-2 border-b px-3 py-2 text-left text-xs",
                          selectedGroup === index && "bg-primary/10",
                        )}
                      >
                        <span className="text-muted-foreground text-right">{index}</span>
                        <span>
                          <b>
                            行 {rowGroups.slice(0, index).reduce((sum, item) => sum + Number(item.num_rows), 0) + 1}–
                            {rowGroups
                              .slice(0, index + 1)
                              .reduce((sum, item) => sum + Number(item.num_rows), 0)
                              .toLocaleString()}
                          </b>
                          <span className="text-muted-foreground mt-1 block">
                            {Number(group.num_rows).toLocaleString()} rows · {group.columns.length} column chunks
                          </span>
                        </span>
                        <span className="text-right tabular-nums">
                          {formatBytes(group.total_compressed_size ?? group.total_byte_size)}
                        </span>
                      </div>
                    ))}
                  </div>
                  {rowGroups[selectedGroup] && (
                    <div className="bg-muted/20 border-t p-3">
                      <div className="mb-2 flex items-center justify-between text-xs">
                        <b>Row group {selectedGroup} 列块</b>
                        <span>{Number(rowGroups[selectedGroup].num_rows).toLocaleString()} 行</span>
                      </div>
                      <div
                        className="max-h-56 space-y-1 overflow-auto"
                        role="listbox"
                        aria-label={`Row group ${selectedGroup} 列块`}
                      >
                        {rowGroups[selectedGroup].columns.map((chunk, index) => {
                          const path = chunk.meta_data?.path_in_schema.join(".") ?? `column ${index + 1}`;
                          const info: ParquetColumnInfo | undefined = columns.find((column) => column.name === path);
                          const firstVisibleColumn = rowGroups[selectedGroup].columns.findIndex((item, itemIndex) => {
                            const itemPath = item.meta_data?.path_in_schema.join(".") ?? `column ${itemIndex + 1}`;
                            return itemPath === selectedColumn;
                          });
                          return (
                            <div
                              key={`${path}-${index}`}
                              onClick={() => setSelectedColumn(path)}
                              role="option"
                              aria-selected={selectedColumn === path}
                              tabIndex={selectedColumn === path || (firstVisibleColumn < 0 && index === 0) ? 0 : -1}
                              onKeyDown={handleSelectionListKeyDown}
                              className={cn(
                                "focus-windows hover:bg-background grid w-full grid-cols-[minmax(0,1fr)_auto_auto] gap-3 rounded px-2 py-1.5 text-left text-xs",
                                selectedColumn === path && "bg-background",
                              )}
                            >
                              <span className="truncate font-medium">{path}</span>
                              <span className="text-muted-foreground">{chunk.meta_data?.codec ?? "?"}</span>
                              <span>{formatBytes(chunk.meta_data?.total_compressed_size ?? 0n)}</span>
                              <span className="text-muted-foreground col-span-3 truncate">
                                min{" "}
                                {formatCell(chunk.meta_data?.statistics?.min_value ?? chunk.meta_data?.statistics?.min)}{" "}
                                · max{" "}
                                {formatCell(chunk.meta_data?.statistics?.max_value ?? chunk.meta_data?.statistics?.max)}{" "}
                                · null {Number(chunk.meta_data?.statistics?.null_count ?? 0).toLocaleString()} · offset{" "}
                                {String(chunk.meta_data?.data_page_offset ?? chunk.file_offset)}
                              </span>
                              <span className="sr-only">{info?.logicalType}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  {selectedColumn &&
                    (() => {
                      const column = columns.find((item) => item.name === selectedColumn);
                      if (!column) return null;
                      return (
                        <div className="border-t p-3 text-xs">
                          <div className="mb-2 font-semibold">列统计 · {column.name}</div>
                          <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                            <span className="text-muted-foreground">类型</span>
                            <span>
                              {column.type}
                              {column.logicalType ? ` · ${column.logicalType}` : ""}
                            </span>
                            <span className="text-muted-foreground">压缩大小</span>
                            <span>{formatBytes(column.compressed)}</span>
                            <span className="text-muted-foreground">未压缩大小</span>
                            <span>{formatBytes(column.uncompressed)}</span>
                            <span className="text-muted-foreground">NULL 数</span>
                            <span>{column.nulls.toLocaleString()}</span>
                            <span className="text-muted-foreground">行组块数</span>
                            <span>{column.chunks}</span>
                          </div>
                        </div>
                      );
                    })()}
                </section>
                <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs xl:col-span-2">
                  <Badge variant="outline">Created by {metadata.created_by || "未知"}</Badge>
                  <Badge variant="outline">Footer {formatBytes(metadata.metadata_length)}</Badge>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      void downloadBlob(
                        new Blob([stringifyParquetMetadata(metadata)], { type: "application/json;charset=utf-8" }),
                        `${loaded.name}.metadata.json`,
                      )
                    }
                  >
                    <Download className="mr-1 size-3.5" />
                    导出元数据 JSON
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      <Dialog open={mediaPreview !== null} onOpenChange={(open) => !open && setMediaPreview(null)}>
        {mediaPreview && (
          <MediaPreview media={mediaPreview.media} fileName={mediaPreview.fileName} url={mediaPreview.url} />
        )}
      </Dialog>
    </PageShell>
  );
}

import { useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { AlertCircle, ChartColumn, Code2, Download, FileCode2, FolderOpen, LoaderCircle } from "lucide-react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { StaggerList } from "@/components/layout/motion";
import { CodeStatsCharts } from "@/components/code-stats/CodeStatsCharts";
import { CodeStatsTable } from "@/components/code-stats/CodeStatsTable";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  DEFAULT_CODE_EXCLUDES,
  downloadCodeStats,
  formatCount,
  parseCodeExcludes,
  percentage,
  reportFilename,
} from "@/lib/code-stats";
import { formatError } from "@/lib/feedback";
import { cancelCodeStats, getCodeStatsProgress, scanCodeStats } from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import type { CodeStatsReport } from "@/types/code-stats";

export default function CodeStatsPage() {
  const [path, setPath] = useState("");
  const [excludes, setExcludes] = useState(DEFAULT_CODE_EXCLUDES);
  const [includeHidden, setIncludeHidden] = useState(false);
  const [respectIgnore, setRespectIgnore] = useState(true);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<CodeStatsReport | null>(null);
  const [language, setLanguage] = useState("");
  const [progress, setProgress] = useState<{
    visitedFiles: number;
    processedFiles: number;
    currentFile: string;
  } | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const activeJob = useRef<string | null>(null);
  const running = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (activeJob.current) void cancelCodeStats(activeJob.current).catch(() => {});
    };
  }, []);
  useEffect(() => {
    if (!busy) return;
    let disposed = false;
    let polling = false;
    const poll = async () => {
      if (polling || !activeJob.current) return;
      const id = activeJob.current;
      polling = true;
      try {
        const update = await getCodeStatsProgress(id);
        if (!disposed && activeJob.current === id && update) setProgress(update);
      } catch {
        // The final scan promise remains authoritative if a progress read fails.
      } finally {
        polling = false;
      }
    };
    const timer = setInterval(() => void poll(), 400);
    void poll();
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [busy]);
  const desktop = isTauriRuntime();
  const options = { path: path.trim(), excludes: parseCodeExcludes(excludes), includeHidden, respectIgnore };
  const changed = report && JSON.stringify(options) !== JSON.stringify(report.options);

  async function chooseDirectory() {
    if (picking || running.current) return;
    setPicking(true);
    setError(null);
    try {
      const selected = await open({ directory: true, multiple: false, title: "选择要统计的代码目录" });
      if (typeof selected === "string" && mounted.current) setPath(selected);
    } catch (cause) {
      if (mounted.current) setError(formatError(cause));
    } finally {
      if (mounted.current) setPicking(false);
    }
  }

  async function startScan() {
    if (running.current || picking || !path.trim() || !desktop) return;
    running.current = true;
    setBusy(true);
    setError(null);
    setCancelled(false);
    setCancelling(false);
    setProgress({ visitedFiles: 0, processedFiles: 0, currentFile: "" });
    const jobId = crypto.randomUUID();
    activeJob.current = jobId;
    try {
      const result = await scanCodeStats(options, jobId);
      if (mounted.current) {
        setReport(result);
        setLanguage("");
      }
    } catch (cause) {
      if (mounted.current) {
        const taskError = cause && typeof cause === "object" ? (cause as { code?: unknown; message?: unknown }) : null;
        const message = typeof taskError?.message === "string" ? taskError.message : formatError(cause);
        if (taskError?.code === "cancelled" || message.includes("统计已取消")) setCancelled(true);
        else setError(message);
      }
    } finally {
      running.current = false;
      if (activeJob.current === jobId) activeJob.current = null;
      if (mounted.current) setBusy(false);
    }
  }

  async function cancelScan() {
    const id = activeJob.current;
    if (!id || cancelling) return;
    setCancelling(true);
    try {
      const accepted = await cancelCodeStats(id);
      if (mounted.current && activeJob.current === id && !accepted) setCancelling(false);
    } catch (cause) {
      if (mounted.current && activeJob.current === id) {
        setCancelling(false);
        setError(`无法请求取消：${formatError(cause)}`);
      }
    }
  }

  return (
    <PageShell wide>
      <ToolPageHead
        kicker="TOOLS / CODE STATISTICS"
        title="代码量统计"
        actions={
          <Badge variant="secondary" className="gap-1.5 font-mono">
            <Code2 className="size-3.5" />
            tokei 14
          </Badge>
        }
      />
      <div className="space-y-6">
        <Card>
          <CardContent className="space-y-4 pt-6">
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void startScan();
              }}
              className="space-y-2"
            >
              <Label htmlFor="code-stats-path">项目目录</Label>
              <div className="flex flex-wrap gap-2">
                <Input
                  id="code-stats-path"
                  value={path}
                  onChange={(event) => setPath(event.target.value)}
                  placeholder="例如 D:\Projects\my-app"
                  className="min-w-48 flex-1 font-mono text-sm"
                  disabled={busy || picking || !desktop}
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || picking || !desktop}
                  onClick={() => void chooseDirectory()}
                >
                  <FolderOpen className="size-4" />
                  {picking ? "选择中…" : "选择目录"}
                </Button>
                {busy && (
                  <Button type="button" variant="outline" disabled={cancelling} onClick={() => void cancelScan()}>
                    {cancelling ? "正在停止…" : "取消统计"}
                  </Button>
                )}
                <Button type="submit" disabled={busy || picking || !path.trim() || !desktop}>
                  {busy ? (
                    <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" />
                  ) : (
                    <ChartColumn className="size-4" />
                  )}
                  {busy ? "统计中…" : "开始统计"}
                </Button>
              </div>
            </form>
            <div className="flex flex-wrap gap-x-6 gap-y-3">
              <div className="flex items-center gap-2">
                <Switch
                  id="code-stats-ignore"
                  checked={respectIgnore}
                  onCheckedChange={setRespectIgnore}
                  disabled={busy}
                />
                <Label htmlFor="code-stats-ignore">遵循忽略文件</Label>
              </div>
              <div className="flex items-center gap-2">
                <Switch
                  id="code-stats-hidden"
                  checked={includeHidden}
                  onCheckedChange={setIncludeHidden}
                  disabled={busy}
                />
                <Label htmlFor="code-stats-hidden">包含隐藏文件</Label>
              </div>
            </div>
            <details className="group rounded-md border">
              <summary className="text-muted-foreground cursor-pointer px-3 py-2 text-xs">
                排除规则 · {options.excludes.length} 条
              </summary>
              <div className="space-y-2 border-t p-3">
                <Label htmlFor="code-stats-excludes">附加排除规则（每行一条）</Label>
                <Textarea
                  id="code-stats-excludes"
                  value={excludes}
                  onChange={(event) => setExcludes(event.target.value)}
                  disabled={busy}
                  className="h-36 font-mono text-xs"
                />
                <p className="text-muted-foreground text-xs">
                  支持 .gitignore 风格，例如 node_modules、*.min.js、/generated。以 /
                  开头的规则相对所选目录；这些规则始终生效。
                </p>
              </div>
            </details>
            <p className="text-muted-foreground text-xs">
              {respectIgnore
                ? "遵循 .gitignore、.ignore、.tokeignore 等忽略规则。"
                : "忽略文件规则已关闭，依赖和生成文件可能计入。"}
              仅在本机读取目录，跳过符号链接与无法识别的文件类型。
            </p>
            {!desktop && (
              <p role="status" className="text-muted-foreground text-sm">
                请在桌面应用中使用此工具，以读取本地项目目录。
              </p>
            )}
            {busy && (
              <p role="status" className="text-muted-foreground flex items-center gap-2 text-sm">
                <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" />
                {cancelling
                  ? "正在停止，当前文件解析完成后结束。"
                  : `已检查 ${formatCount(progress?.visitedFiles ?? 0)} 个文件，已处理 ${formatCount(progress?.processedFiles ?? 0)} 个源文件。`}
                {!cancelling && " 离开页面将请求取消统计。"}
              </p>
            )}
            {busy && progress?.currentFile && (
              <p className="text-muted-foreground truncate font-mono text-xs" title={progress.currentFile}>
                {progress.currentFile}
              </p>
            )}
            {cancelled && !busy && (
              <p role="status" className="text-muted-foreground text-sm">
                统计已取消；未发布不完整结果。{report ? "下方保留上次成功的统计结果。" : ""}
              </p>
            )}
            {error && (
              <div
                role="alert"
                className="border-destructive/30 bg-destructive/5 text-destructive flex items-start gap-2 rounded-md border p-3 text-sm"
              >
                <AlertCircle className="mt-0.5 size-4 shrink-0" />
                <span className="break-all">
                  {error}
                  {report ? "。下方保留上次成功的统计结果。" : ""}
                </span>
              </div>
            )}
          </CardContent>
        </Card>

        {!report && !busy && (
          <div className="flex flex-col items-center rounded-md border border-dashed px-6 py-16 text-center">
            <FileCode2 className="text-muted-foreground mb-4 size-9" />
            <h2 className="font-medium">从一个代码目录开始</h2>
            <p className="text-muted-foreground mt-2 max-w-md text-sm leading-relaxed">
              统计后查看代码、注释、空白行和文件数量，对比语言分布，并搜索或导出文件明细。
            </p>
          </div>
        )}

        {report && (
          <div className="space-y-6" aria-busy={busy}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <p className="font-mono text-sm break-all">{report.root}</p>
                <p className="text-muted-foreground text-xs">
                  {new Date(report.scannedAt).toLocaleString("zh-CN")} · 用时 {(report.elapsedMs / 1000).toFixed(2)} 秒
                  · {report.languages.length} 种语言
                  {busy ? " · 显示上次结果" : changed ? " · 条件已修改，请重新统计" : ""}
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  downloadCodeStats(
                    JSON.stringify(report, null, 2),
                    `${reportFilename(report)}.json`,
                    "application/json",
                  )
                }
              >
                <Download className="size-4" />
                导出报告 JSON
              </Button>
            </div>
            {report.warnings.length > 0 && (
              <details className="border-warning/40 rounded-md border p-3">
                <summary className="cursor-pointer text-sm">部分文件或目录未能读取，当前结果可能不完整</summary>
                <ul className="text-muted-foreground mt-2 list-inside list-disc space-y-1 text-xs break-all">
                  {report.warnings.map((warning, index) => (
                    <li key={index}>{warning}</li>
                  ))}
                </ul>
              </details>
            )}
            <StaggerList key={report.scannedAt} className="grid grid-cols-2 gap-3 md:grid-cols-5">
              {[
                {
                  label: "代码行",
                  value: report.totals.code,
                  note: `${percentage(report.totals.code, report.totals.lines).toFixed(1)}% 总行数`,
                },
                {
                  label: "注释行",
                  value: report.totals.comments,
                  note: `${percentage(report.totals.comments, report.totals.lines).toFixed(1)}% 总行数`,
                },
                {
                  label: "空白行",
                  value: report.totals.blanks,
                  note: `${percentage(report.totals.blanks, report.totals.lines).toFixed(1)}% 总行数`,
                },
                { label: "总行数", value: report.totals.lines, note: "代码 + 注释 + 空白" },
                { label: "文件数", value: report.totals.files, note: `${report.languages.length} 种语言` },
              ].map((item) => (
                <Card key={item.label} className="h-full">
                  <CardContent className="p-4">
                    <p className="text-muted-foreground text-xs">{item.label}</p>
                    <p className="mt-2 font-mono text-2xl font-semibold tracking-tight tabular-nums">
                      {formatCount(item.value)}
                    </p>
                    <p className="text-muted-foreground mt-1 text-xs">{item.note}</p>
                  </CardContent>
                </Card>
              ))}
            </StaggerList>
            {report.totals.files > 0 ? (
              <>
                <CodeStatsCharts report={report} language={language} onLanguageChange={setLanguage} />
                <p className="text-muted-foreground text-xs leading-relaxed">
                  统计口径：由 tokei
                  识别代码、注释与空白行。按文件的主语言归组，嵌入语言递归并入所属文件，每个文件仅计一次；未识别的文件不计入。图表展示全项目，筛选仅作用于明细表与
                  CSV 导出。
                </p>
                <CodeStatsTable
                  key={report.scannedAt}
                  report={report}
                  language={language}
                  onLanguageChange={setLanguage}
                />
              </>
            ) : (
              <div
                role="status"
                className="text-muted-foreground rounded-md border border-dashed p-10 text-center text-sm"
              >
                未找到可统计的源文件。请检查目录、隐藏文件开关及排除规则。
              </div>
            )}
          </div>
        )}
      </div>
    </PageShell>
  );
}

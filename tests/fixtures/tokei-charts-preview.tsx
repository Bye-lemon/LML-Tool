import { useState } from "react";
import { createRoot } from "react-dom/client";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { StaggerList } from "@/components/layout/motion";
import { CodeStatsCharts } from "./code-stats-recharts";
import { TanStackCodeStatsCharts } from "@/components/code-stats/TanStackCodeStatsCharts";
import { CodeStatsTable } from "@/components/code-stats/CodeStatsTable";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import { formatCount } from "@/lib/code-stats";
import type { CodeStatsReport } from "@/types/code-stats";
import snapshot from "./code-stats-project.json";
import "@/index.css";

const sourceLanguages = new Set([
  "Rust",
  "TSX",
  "TypeScript",
  "JavaScript",
  "CSS",
  "Python",
  "HTML",
  "PowerShell",
  "C",
  "C++",
  "C#",
  "JSX",
]);
const initialDark = new URLSearchParams(location.search).get("theme") === "dark";
document.documentElement.classList.toggle("dark", initialDark);

function Preview() {
  const [engine, setEngine] = useState("tanstack");
  const [sourceOnly, setSourceOnly] = useState(false);
  const [language, setLanguage] = useState("");
  const [dark, setDark] = useState(initialDark);
  const sourceFiles = snapshot.files.filter(
    (row) =>
      sourceLanguages.has(row.language) &&
      ["src/", "src-tauri/src/", "scripts/", "tests/"].some((prefix) => row.path.startsWith(prefix)),
  );
  const sourceRows = new Map<string, CodeStatsReport["languages"][number]>();
  for (const file of sourceFiles) {
    const row = sourceRows.get(file.language) ?? {
      language: file.language,
      files: 0,
      code: 0,
      comments: 0,
      blanks: 0,
      lines: 0,
    };
    sourceRows.set(file.language, {
      language: file.language,
      files: row.files + 1,
      code: row.code + file.code,
      comments: row.comments + file.comments,
      blanks: row.blanks + file.blanks,
      lines: row.lines + file.lines,
    });
  }
  const report: CodeStatsReport = sourceOnly
    ? {
        ...snapshot,
        files: sourceFiles,
        languages: [...sourceRows.values()].sort((a, b) => b.code - a.code || a.language.localeCompare(b.language)),
        totals: [...sourceRows.values()].reduce(
          (sum, row) => ({
            files: sum.files + row.files,
            code: sum.code + row.code,
            comments: sum.comments + row.comments,
            blanks: sum.blanks + row.blanks,
            lines: sum.lines + row.lines,
          }),
          { files: 0, code: 0, comments: 0, blanks: 0, lines: 0 },
        ),
      }
    : snapshot;
  function changeScope(value: boolean) {
    setSourceOnly(value);
    setLanguage("");
  }
  return (
    <TooltipProvider>
      <PageShell wide>
        <ToolPageHead
          title="lml-tool · 代码统计"
          help="使用项目现有 Tokei 扫描器生成的工程快照。工程源码只统计 src、src-tauri/src、scripts、tests 下的源码语言，包含测试，排除 vendor、资源与配置；目录内的生成代码仍可能计入。"
          actions={
            <Button
              variant="outline"
              onClick={() => {
                document.documentElement.classList.toggle("dark", !dark);
                setDark(!dark);
              }}
            >
              {dark ? "浅色" : "深色"}
            </Button>
          }
        />
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div role="group" aria-label="图表引擎" className="flex gap-1 rounded-md border p-1">
            <Button
              size="sm"
              variant={engine === "tanstack" ? "secondary" : "ghost"}
              aria-pressed={engine === "tanstack"}
              onClick={() => setEngine("tanstack")}
            >
              TanStack Charts
            </Button>
            <Button
              size="sm"
              variant={engine === "recharts" ? "secondary" : "ghost"}
              aria-pressed={engine === "recharts"}
              onClick={() => setEngine("recharts")}
            >
              Recharts 对照
            </Button>
          </div>
          <div role="group" aria-label="统计范围" className="flex gap-1">
            <Button
              size="sm"
              variant={!sourceOnly ? "secondary" : "ghost"}
              aria-pressed={!sourceOnly}
              onClick={() => changeScope(false)}
            >
              全部文件
            </Button>
            <Button
              size="sm"
              variant={sourceOnly ? "secondary" : "ghost"}
              aria-pressed={sourceOnly}
              onClick={() => changeScope(true)}
            >
              工程源码
            </Button>
          </div>
        </div>
        <p className="text-muted-foreground mb-4 text-xs">
          快照：{new Date(snapshot.scannedAt).toLocaleString("zh-CN")} · 排除依赖、构建产物与本地缓存 ·{" "}
          {sourceOnly ? "工程源码目录" : "包含 JSON、文档、配置和资源文件"}
        </p>
        {sourceOnly && (
          <p className="text-muted-foreground mb-4 text-xs">
            当前语言：{report.languages.map((row) => row.language).join("、")}
          </p>
        )}
        <StaggerList className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            ["代码行", report.totals.code],
            ["注释行", report.totals.comments],
            ["空白行", report.totals.blanks],
            ["文件", report.totals.files],
          ].map(([label, count]) => (
            <div key={label} className="bg-card rounded-md border px-4 py-3">
              <p className="text-muted-foreground text-xs">{label}</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums">{formatCount(Number(count))}</p>
            </div>
          ))}
        </StaggerList>
        <div className="space-y-5">
          {engine === "tanstack" ? (
            <TanStackCodeStatsCharts report={report} language={language} onLanguageChange={setLanguage} />
          ) : (
            <CodeStatsCharts report={report} language={language} onLanguageChange={setLanguage} />
          )}
          <div aria-live="polite" className="flex items-center gap-3 text-sm">
            <span>当前筛选：{language || "全部语言"}</span>
            {language && (
              <Button variant="outline" size="sm" onClick={() => setLanguage("")}>
                清除筛选
              </Button>
            )}
          </div>
          {report.warnings.map((warning) => (
            <p key={warning} role="alert">
              {warning}
            </p>
          ))}
          {report.filesTruncated && <p role="status">文件明细已截断，汇总仍包含全部扫描结果。</p>}
          <CodeStatsTable report={report} language={language} onLanguageChange={setLanguage} />
          <details className="text-muted-foreground text-xs">
            <summary className="cursor-pointer">统计口径</summary>
            <div className="space-y-2 py-3">
              <p>
                目录：{snapshot.root}。尊重忽略规则，不包含隐藏文件。快照包含未提交工作区文件，不能视为提交版本规模。
              </p>
              <p>排除目录：{snapshot.options.excludes.join("、")}。</p>
              <p>
                Tokei 按语言语法分类行数，Markdown
                等格式的分类不等于源代码工作量。工程源码按目录和语言筛选，仍可能包含生成文件。
              </p>
            </div>
          </details>
        </div>
      </PageShell>
    </TooltipProvider>
  );
}

createRoot(document.getElementById("root")!).render(<Preview />);

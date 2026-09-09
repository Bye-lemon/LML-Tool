import type { CodeFileStats, CodeLanguageStats, CodeStatsReport } from "@/types/code-stats";
import { save } from "@tauri-apps/plugin-dialog";
import { isTauriRuntime } from "@/lib/tools-constants";
import { syncFileSaveAllowlist, writeTextToFile } from "@/lib/tauri-commands";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";

export const DEFAULT_CODE_EXCLUDES = ".git\nnode_modules\ntarget\ndist\nbuild\n.venv\nvenv";
export const CODE_STATS_PAGE_SIZE = 50;
export const formatCount = (value: number) => value.toLocaleString("zh-CN");
export const percentage = (value: number, total: number) => (total > 0 ? (value / total) * 100 : 0);

export function parseCodeExcludes(input: string): string[] {
  return [
    ...new Set(
      input
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean),
    ),
  ];
}

// Stable by name, so filtering or changing the sort never changes a language's color.
const LANGUAGE_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-6)",
  "var(--chart-7)",
  "var(--chart-8)",
];
const COMMON_LANGUAGE_COLORS: Record<string, string> = {
  TypeScript: "var(--chart-1)",
  TSX: "var(--chart-2)",
  Rust: "var(--chart-8)",
  JSON: "var(--chart-5)",
  CSS: "var(--chart-4)",
  Python: "var(--chart-7)",
  TOML: "var(--chart-3)",
  JavaScript: "var(--chart-3)",
  JSX: "var(--chart-2)",
  HTML: "var(--chart-7)",
  Markdown: "var(--chart-6)",
};
export function languageColor(language: string): string {
  if (COMMON_LANGUAGE_COLORS[language]) return COMMON_LANGUAGE_COLORS[language];
  let hash = 0;
  for (const char of language) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return LANGUAGE_COLORS[hash % LANGUAGE_COLORS.length]!;
}

export function languageDistribution(languages: CodeLanguageStats[], limit = 7) {
  const sorted = languages
    .filter((row) => row.code > 0)
    .sort((a, b) => b.code - a.code || a.language.localeCompare(b.language));
  const visible = sorted
    .slice(0, limit)
    .map((row) => ({ name: row.language, value: row.code, color: languageColor(row.language) }));
  const rest = sorted.slice(limit);
  if (rest.length)
    visible.push({
      name: `其他 ${rest.length} 种语言`,
      value: rest.reduce((sum, row) => sum + row.code, 0),
      color: "var(--muted-foreground)",
    });
  return visible;
}

export type StatsSortKey = "name" | "files" | "code" | "comments" | "blanks" | "lines";
export type StatsSort = { key: StatsSortKey; direction: "asc" | "desc" };

export function filterSortStats<T extends CodeLanguageStats | CodeFileStats>(
  rows: T[],
  query: string,
  language: string,
  sort: StatsSort,
): T[] {
  const needle = query.trim().toLocaleLowerCase();
  const name = (row: T) => ("path" in row ? row.path : row.language);
  return rows
    .filter(
      (row) =>
        (!language || row.language === language) &&
        (!needle || `${name(row)} ${row.language}`.toLocaleLowerCase().includes(needle)),
    )
    .sort((a, b) => {
      const difference =
        sort.key === "name"
          ? name(a).localeCompare(name(b), "zh-CN")
          : sort.key === "files"
            ? ("files" in a ? a.files : 0) - ("files" in b ? b.files : 0)
            : a[sort.key] - b[sort.key];
      return (sort.direction === "asc" ? difference : -difference) || name(a).localeCompare(name(b));
    });
}

function csvCell(value: string | number): string {
  // Prevent filenames starting with =, +, - or @ from becoming spreadsheet formulas.
  const text = typeof value === "string" && /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value);
  return `"${text.replaceAll('"', '""')}"`;
}

export function codeStatsCsv(rows: CodeLanguageStats[] | CodeFileStats[], kind: "languages" | "files"): string {
  const header =
    kind === "languages"
      ? ["语言", "文件数", "代码行", "注释行", "空白行", "总行数"]
      : ["相对路径", "语言", "代码行", "注释行", "空白行", "总行数"];
  return (
    "\uFEFF" +
    [
      header,
      ...rows.map((row) => [
        ...("path" in row ? [row.path, row.language] : [row.language, row.files]),
        row.code,
        row.comments,
        row.blanks,
        row.lines,
      ]),
    ]
      .map((row) => row.map(csvCell).join(","))
      .join("\r\n")
  );
}

let exporting = false;
export async function downloadCodeStats(content: string, filename: string, mime: string): Promise<void> {
  if (exporting) return;
  exporting = true;
  try {
    if (isTauriRuntime()) {
      const extension = filename.endsWith(".csv") ? "csv" : "json";
      const path = await save({
        title: "导出代码统计",
        defaultPath: filename,
        filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
      });
      if (!path) return;
      await syncFileSaveAllowlist(path);
      await writeTextToFile(content, path);
      notifyOperationSuccess("统计报告已保存", path);
    } else {
      const url = URL.createObjectURL(new Blob([content], { type: mime }));
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  } catch (error) {
    notifyOperationError("导出代码统计失败", error);
  } finally {
    exporting = false;
  }
}

export function reportFilename(report: CodeStatsReport): string {
  return `${report.root.split(/[\\/]/).filter(Boolean).at(-1) || "project"}-code-stats`;
}

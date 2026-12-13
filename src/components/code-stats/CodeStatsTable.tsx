import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Download, Search } from "@/components/ui/fluent-icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DataGridCell,
  DataGridHead,
  DataGridHeader,
  DataGridRow,
  DataGridScrollRegion,
} from "@/components/ui/data-grid";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EmptyState } from "@/components/layout/EmptyState";
import { SearchArt } from "@/components/layout/state-art";
import {
  CODE_STATS_PAGE_SIZE,
  codeStatsCsv,
  downloadCodeStats,
  filterSortStats,
  formatCount,
  languageColor,
  percentage,
  reportFilename,
  type StatsSort,
  type StatsSortKey,
} from "@/lib/code-stats";
import { STATE_COPY } from "@/lib/state-copy";
import type { CodeStatsReport } from "@/types/code-stats";
import { useNavigationButtonFocus } from "@/hooks/useNavigationButtonFocus";

export function CodeStatsTable({
  report,
  language,
  onLanguageChange,
}: {
  report: CodeStatsReport;
  language: string;
  onLanguageChange: (language: string) => void;
}) {
  const { previousRef, nextRef, navigate } = useNavigationButtonFocus();
  const [kind, setKind] = useState<"languages" | "files">("languages");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<StatsSort>({ key: "code", direction: "desc" });
  const [page, setPage] = useState(0);
  const rows = useMemo(
    () =>
      kind === "languages"
        ? filterSortStats(report.languages, query, language, sort)
        : filterSortStats(report.files, query, language, sort),
    [kind, report, query, language, sort],
  );
  const pages = Math.max(1, Math.ceil(rows.length / CODE_STATS_PAGE_SIZE));
  const currentPage = Math.min(page, pages - 1);
  const visible = rows.slice(currentPage * CODE_STATS_PAGE_SIZE, (currentPage + 1) * CODE_STATS_PAGE_SIZE);

  const sortHeader = (key: StatsSortKey, label: string, numeric = true) => {
    const active = sort.key === key;
    const Icon = active ? (sort.direction === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
    return (
      <DataGridHead
        key={key}
        scope="col"
        className={numeric ? "text-right" : ""}
        aria-sort={active ? (sort.direction === "asc" ? "ascending" : "descending") : "none"}
      >
        <Button
          variant="ghost"
          size="bare"
          type="button"
          className={`hover:text-foreground inline-flex items-center gap-1 py-2 whitespace-nowrap ${numeric ? "justify-end" : ""}`}
          onClick={() => {
            setSort({ key, direction: active && sort.direction === "desc" ? "asc" : "desc" });
            setPage(0);
          }}
        >
          {label}
          <Icon className="size-3" aria-hidden />
        </Button>
      </DataGridHead>
    );
  };

  return (
    <Tabs
      asChild
      value={kind}
      onValueChange={(value) => {
        setKind(value as "languages" | "files");
        setPage(0);
        setSort({ key: "code", direction: "desc" });
      }}
    >
      <section className="space-y-3" aria-label="统计明细">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList aria-label="统计明细视图">
            <TabsTrigger value="languages">语言汇总</TabsTrigger>
            <TabsTrigger value="files">文件明细</TabsTrigger>
          </TabsList>
          <Button
            variant="outline"
            size="sm"
            disabled={!rows.length}
            onClick={() =>
              downloadCodeStats(
                codeStatsCsv(rows, kind),
                `${reportFilename(report)}-${kind}.csv`,
                "text/csv;charset=utf-8",
              )
            }
          >
            <Download className="size-4" />
            导出当前筛选 CSV
          </Button>
        </div>
        <TabsContent value={kind} className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-48 flex-1">
              <Search className="text-muted-foreground pointer-events-none absolute top-2.5 left-3 size-4" />
              <Input
                aria-label="搜索统计明细"
                placeholder={kind === "files" ? "搜索相对路径或语言…" : "搜索语言…"}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setPage(0);
                }}
                className="pl-9"
              />
            </div>
            <NativeSelect
              aria-label="筛选语言"
              className="bg-background h-9 max-w-56 rounded-md border px-3 text-sm"
              value={language}
              onChange={(event) => {
                onLanguageChange(event.target.value);
                setPage(0);
              }}
            >
              <NativeSelectOption value="">全部语言</NativeSelectOption>
              {report.languages.map((row) => (
                <NativeSelectOption key={row.language} value={row.language}>
                  {row.language}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            {(query || language) && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setQuery("");
                  onLanguageChange("");
                  setPage(0);
                }}
              >
                清除筛选
              </Button>
            )}
          </div>
          {kind === "files" && report.filesTruncated && (
            <p className="text-muted-foreground text-xs" role="status">
              文件明细及其导出仅包含代码量最大的 {formatCount(report.files.length)} 个文件；语言汇总与图表仍包含全部{" "}
              {formatCount(report.totals.files)} 个文件。
            </p>
          )}
          <DataGridScrollRegion
            label={kind === "languages" ? "语言汇总表，可横向滚动" : "文件明细表，可横向滚动"}
            axis="horizontal"
            focusable={visible.length > 0}
            className="rounded-md border"
          >
            <DataGridRecords
              unwrapped
              aria-label={kind === "languages" ? "语言汇总表" : "文件明细表"}
              className="min-w-[700px]"
              records={visible.map((row, __gridIndex) => {
                return {
                  id: String("path" in row ? row.path : row.language),
                  cells: [
                    <DataGridHead scope="row" className="h-auto px-2 py-2 font-normal">
                      {"path" in row ? (
                        <span className="block max-w-[24rem] truncate font-mono text-xs" title={row.path}>
                          {row.path}
                        </span>
                      ) : (
                        <Button
                          variant="ghost"
                          size="bare"
                          type="button"
                          className="hover:text-primary inline-flex items-center gap-2 font-medium"
                          onClick={() => {
                            setKind("files");
                            onLanguageChange(row.language);
                            setQuery("");
                            setPage(0);
                          }}
                        >
                          <span className="size-2 rounded-full" style={{ background: languageColor(row.language) }} />
                          {row.language}
                        </Button>
                      )}
                    </DataGridHead>,
                    <DataGridCell
                      className={"files" in row ? "text-right font-mono tabular-nums" : "text-muted-foreground text-xs"}
                    >
                      {"files" in row ? formatCount(row.files) : row.language}
                    </DataGridCell>,
                    <DataGridCell className="text-right font-mono font-medium tabular-nums">
                      {formatCount(row.code)}
                    </DataGridCell>,
                    <DataGridCell className="text-muted-foreground text-right font-mono tabular-nums">
                      {formatCount(row.comments)}
                    </DataGridCell>,
                    <DataGridCell className="text-muted-foreground text-right font-mono tabular-nums">
                      {formatCount(row.blanks)}
                    </DataGridCell>,
                    <DataGridCell className="text-right font-mono tabular-nums">{formatCount(row.lines)}</DataGridCell>,
                    "files" in row && (
                      <DataGridCell className="text-right font-mono text-xs tabular-nums">
                        {percentage(row.code, report.totals.code).toFixed(1)}%
                      </DataGridCell>
                    ),
                  ],
                  renderRow: (__gridCells: DataGridRowContent) => <DataGridRow>{__gridCells}</DataGridRow>,
                };
              })}
              header={
                <>
                  <DataGridHeader>
                    <DataGridRow>
                      {sortHeader("name", kind === "languages" ? "语言" : "相对路径", false)}
                      {kind === "languages" ? (
                        sortHeader("files", "文件数")
                      ) : (
                        <DataGridHead scope="col">语言</DataGridHead>
                      )}
                      {sortHeader("code", "代码行")}
                      {sortHeader("comments", "注释行")}
                      {sortHeader("blanks", "空白行")}
                      {sortHeader("lines", "总行数")}
                      {kind === "languages" && (
                        <DataGridHead scope="col" className="text-right">
                          代码占比
                        </DataGridHead>
                      )}
                    </DataGridRow>
                  </DataGridHeader>
                </>
              }
              afterRows={
                <>
                  {!visible.length && (
                    <DataGridRow>
                      <DataGridCell colSpan={kind === "languages" ? 7 : 6} className="p-3">
                        <EmptyState
                          className="py-6"
                          illustration={<SearchArt className="w-[160px]" />}
                          title={STATE_COPY["no-results"].title}
                          description="当前搜索与语言筛选下没有任何一行。"
                          quote={STATE_COPY["no-results"].quote}
                          quoteBy={STATE_COPY["no-results"].quoteBy}
                          action={
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setQuery("");
                                onLanguageChange("");
                                setPage(0);
                              }}
                            >
                              {STATE_COPY["no-results"].action}
                            </Button>
                          }
                        />
                      </DataGridCell>
                    </DataGridRow>
                  )}
                </>
              }
            />
          </DataGridScrollRegion>
          <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-3 text-xs">
            <span role="status" aria-live="polite" aria-atomic="true">
              共 {formatCount(rows.length)} 条 · 每页 {CODE_STATS_PAGE_SIZE} 条
              {kind === "languages" ? " · 点击语言查看文件" : ""}
            </span>
            <div className="flex items-center gap-3">
              <Button
                ref={previousRef}
                variant="outline"
                size="sm"
                disabled={currentPage === 0}
                onClick={(e) => navigate("previous", e.currentTarget, () => setPage(currentPage - 1))}
              >
                上一页
              </Button>
              <span className="font-mono">
                {currentPage + 1} / {pages}
              </span>
              <Button
                ref={nextRef}
                variant="outline"
                size="sm"
                disabled={currentPage >= pages - 1}
                onClick={(e) => navigate("next", e.currentTarget, () => setPage(currentPage + 1))}
              >
                下一页
              </Button>
            </div>
          </div>
        </TabsContent>
      </section>
    </Tabs>
  );
}

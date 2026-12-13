import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { TableAgent } from "@/components/ui/table-agent";
/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- The bounded version table region needs focus for keyboard scrolling. */
import { DataGridHeader, DataGridRow, DataGridHead, DataGridCell } from "@/components/ui/data-grid";
import { RawOutputDialog } from "@/components/development/RawOutputDialog";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt, SearchArt } from "@/components/layout/state-art";
import { STATE_COPY } from "@/lib/state-copy";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import type { ManagedVersion } from "@/lib/development-versions";

export function VersionPicker({
  rows,
  value,
  onSelect,
  output,
}: {
  rows: ManagedVersion[];
  value: string;
  onSelect: (version: string) => void;
  output: string | null;
}) {
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const filtered = rows.filter((row) => row.version.toLowerCase().includes(query));
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="筛选版本"
          placeholder="筛选版本"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="min-w-0 flex-1"
        />
        {output !== null && <RawOutputDialog title="版本查询原始输出" output={output} />}
        {!!rows.length && (
          <span className="text-muted-foreground text-xs" role="status" aria-live="polite">
            显示 {filtered.length} / {rows.length} 个版本
          </span>
        )}
      </div>
      <div
        role="region"
        aria-label="可选工具版本列表，可键盘滚动"
        tabIndex={0}
        className="focus-windows max-h-[clamp(14rem,36dvh,32rem)] overflow-auto rounded-md border"
      >
        <TableAgent
          label="可选工具版本"
          value={value}
          items={filtered.map((row) => ({ value: row.version, label: row.version }))}
          onValueChange={onSelect}
        >
          <DataGridRecords
            unwrapped
            aria-label="可选工具版本"
            className="w-full text-sm"
            records={filtered.map((row, __gridIndex) => {
              return {
                id: String(row.version),
                cells: [
                  <DataGridHead scope="row" className="text-foreground p-2 text-left font-mono">
                    {row.version}
                  </DataGridHead>,
                  <DataGridCell className="p-2">
                    {row.statusLabel ??
                      (row.installed ? "已安装" : row.detected ? "检测到 · 安装归属待核验" : "可用 · 安装状态待核验")}
                    {row.default && (
                      <Badge variant="secondary" className="ml-2">
                        默认
                      </Badge>
                    )}
                    {row.active && (
                      <Badge variant="secondary" className="ml-2">
                        当前使用
                      </Badge>
                    )}
                  </DataGridCell>,
                  <DataGridCell className="p-2 text-right">
                    <Button
                      size="sm"
                      variant={value === row.version ? "secondary" : "outline"}
                      aria-label={`选择版本 ${row.version}`}
                      aria-pressed={value === row.version}
                      onClick={() => onSelect(row.version)}
                    >
                      选择
                    </Button>
                  </DataGridCell>,
                ],
                renderRow: (__gridCells: DataGridRowContent) => (
                  <DataGridRow className={value === row.version ? "bg-accent border-t" : "border-t"}>
                    {__gridCells}
                  </DataGridRow>
                ),
              };
            })}
            header={
              <>
                <DataGridHeader className="fluent-toolbar sticky top-0">
                  <DataGridRow>
                    <DataGridHead scope="col" className="p-2 text-left">
                      版本
                    </DataGridHead>
                    <DataGridHead scope="col" className="p-2 text-left">
                      状态
                    </DataGridHead>
                    <DataGridHead scope="col" className="p-2 text-right">
                      选择
                    </DataGridHead>
                  </DataGridRow>
                </DataGridHeader>
              </>
            }
            afterRows={
              <>
                {!filtered.length &&
                  (rows.length === 0 && output === null ? (
                    <DataGridRow>
                      <DataGridCell colSpan={3} className="p-3">
                        <EmptyState
                          className="py-6"
                          illustration={<DrawerArt className="w-[132px]" />}
                          title={STATE_COPY.empty.title}
                          description="先点「查询可用版本」，结果会列在这里。"
                          quote={STATE_COPY.empty.quote}
                          quoteBy={STATE_COPY.empty.quoteBy}
                        />
                      </DataGridCell>
                    </DataGridRow>
                  ) : rows.length === 0 ? (
                    <DataGridRow>
                      <DataGridCell colSpan={3} className="p-3">
                        <EmptyState
                          className="py-6"
                          illustration={<DrawerArt className="w-[132px]" />}
                          title={STATE_COPY.empty.title}
                          description="原始输出里没有可识别的版本，可手动填写。"
                          quote={STATE_COPY.empty.quote}
                          quoteBy={STATE_COPY.empty.quoteBy}
                        />
                      </DataGridCell>
                    </DataGridRow>
                  ) : (
                    <DataGridRow>
                      <DataGridCell colSpan={3} className="p-3">
                        <EmptyState
                          className="py-6"
                          illustration={<SearchArt className="w-[132px]" />}
                          title={STATE_COPY["no-results"].title}
                          description="当前筛选词没有留下任何版本。"
                          quote={STATE_COPY["no-results"].quote}
                          quoteBy={STATE_COPY["no-results"].quoteBy}
                          action={
                            <Button type="button" size="sm" variant="outline" onClick={() => setSearch("")}>
                              {STATE_COPY["no-results"].action}
                            </Button>
                          }
                        />
                      </DataGridCell>
                    </DataGridRow>
                  ))}
              </>
            }
          />
        </TableAgent>
      </div>
    </div>
  );
}

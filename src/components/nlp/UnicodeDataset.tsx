import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  DataGridHeader,
  DataGridRow,
  DataGridHead,
  DataGridCell,
  DataGridScrollRegion,
} from "@/components/ui/data-grid";
import { Checkbox } from "@/components/ui/checkbox";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { HelpTooltip } from "@/components/ui/tooltip";
import { DatasetInput } from "./DatasetInput";
import { useNlpDataset, jsonDataset } from "@/lib/nlp-dataset";
import { useNlpResource } from "@/lib/nlp-resources";
import { useUnicodeDatasetReport, startUnicodeDataset, cancelUnicodeDataset } from "@/lib/nlp-unicode-dataset-client";
import { NORMALIZATIONS } from "@/lib/nlp-unicode-dataset";
import { visibleCharacter } from "@/lib/nlp-unicode";

export function UnicodeDataset({
  onInspect,
  scope = "/nlp/unicode",
  showInput = true,
}: {
  onInspect: (text: string) => void;
  scope?: string;
  showInput?: boolean;
}) {
  const dataset = useNlpDataset(scope);
  const { report, busy, error } = useUnicodeDatasetReport();
  const [filter, setFilter] = useState("all");
  const [limit, setLimit] = useState(50);
  const [onlyFeatures, setOnlyFeatures] = useState(true);
  const stale = report && report.manifest.fingerprint !== dataset.manifest.fingerprint;
  useNlpResource({
    source: "Unicode 数据集诊断报告",
    kind: "json",
    filename: "unicode-dataset-report.json",
    enabled: !!report,
    description: stale ? "历史输入快照的结果，当前配置已变化" : "包含每条记录、规范化变化和字符分布",
    getText: () => jsonDataset(report),
  });
  const rows =
    report?.rows.filter(
      (row) =>
        filter === "all" ||
        (filter === "failed"
          ? row.status !== "ok"
          : filter === "empty"
            ? row.empty
            : filter === "normalization"
              ? row.changed.length
              : !!row.flags[filter]),
    ) ?? [];
  const distributionRows = report?.distribution.filter((entry) => !onlyFeatures || entry.flags.length) ?? [];
  const flags = [...new Set(report?.rows.flatMap((row) => Object.keys(row.flags)) ?? [])];
  return (
    <div className="space-y-4">
      {showInput && <DatasetInput scope={scope} label="Unicode 检查数据集" />}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          disabled={busy || dataset.busy || !dataset.records.length}
          onClick={() => startUnicodeDataset(dataset.records, dataset.manifest)}
        >
          分析数据集
        </Button>
        {busy && (
          <>
            <span role="status" className="text-muted-foreground text-sm">
              本地分析中，切换页面后继续运行
            </span>
            <Button variant="outline" onClick={cancelUnicodeDataset}>
              取消分析
            </Button>
          </>
        )}
        <p className="text-muted-foreground text-xs">
          每条 ≤64,000 UTF-16 单元，整批累计 ≤4 Mi 个单元；超限记录单列，原文保持不变。
        </p>
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {stale && (
        <Alert>
          <AlertDescription>当前输入或采样设置已变化。下方保留上次输入快照的结果，请重新分析以更新。</AlertDescription>
        </Alert>
      )}
      {report && (
        <>
          <div className="responsive-metrics">
            {[
              ["成功 / 入选", `${report.summary.success} / ${report.summary.selected}`],
              ["无效字段", report.summary.invalid],
              ["超长 / 未扫描", `${report.summary.tooLong} / ${report.summary.unscanned}`],
              ["空白记录", report.summary.empty],
              ["不同码点", report.uniqueCodepoints],
              [
                "字符 / UTF-8 字节",
                `${report.summary.characters.toLocaleString()} / ${report.summary.bytes.toLocaleString()}`,
              ],
            ].map(([label, value]) => (
              <div className="bg-card rounded-lg border p-3" key={label}>
                <p className="text-muted-foreground text-xs">{label}</p>
                <p className="mt-2 font-mono text-lg tabular-nums">{value}</p>
              </div>
            ))}
          </div>
          <section className="bg-card space-y-4 rounded-xl border p-4">
            <div className="flex items-center gap-1">
              <h2 className="text-sm font-semibold">规范化影响与碰撞</h2>
              <HelpTooltip label="碰撞含义">
                碰撞指原文不同、规范化后完全相同；计数只覆盖成功扫描记录。空白、组合标记等特征不等于数据错误。
              </HelpTooltip>
            </div>
            <div className="responsive-metrics">
              {NORMALIZATIONS.map((form) => (
                <div key={form} className="rounded-lg border p-3">
                  <p className="font-mono text-sm">{form}</p>
                  <p className="mt-2 text-sm">
                    {report.summary.normalizationChanges[form]} 条变化 · {report.collisionGroups[form]} 组碰撞
                  </p>
                </div>
              ))}
            </div>
            {report.collisions.length > 0 && (
              <details>
                <summary className="cursor-pointer text-sm">查看碰撞证据（最多 200 组，每组前 20 条）</summary>
                <div className="mt-3 max-h-72 space-y-3 overflow-auto">
                  {report.collisions.map((group, index) => (
                    <div key={index} className="rounded border p-3 text-xs">
                      <p>
                        {group.form} · {group.distinctOriginals} 种原文 / {group.records} 条 · 规范化结果：
                        <code>{group.preview}</code>
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {group.keys.map((key) => {
                          const record = report.rows.find((row) => row.record.key === key)?.record;
                          return (
                            record && (
                              <Button
                                key={key}
                                size="sm"
                                variant="outline"
                                onClick={() => onInspect(record.text ?? "")}
                              >
                                {record.file}:{record.line}
                              </Button>
                            )
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </section>
          <section className="bg-card space-y-4 rounded-xl border p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-semibold">逐条诊断 · {rows.length} 条</h2>
              <NativeSelect
                className="bg-background rounded-md border p-2 text-xs"
                aria-label="Unicode 数据集诊断筛选"
                value={filter}
                onChange={(event) => {
                  setFilter(event.target.value);
                  setLimit(50);
                }}
              >
                <NativeSelectOption value="all">全部记录</NativeSelectOption>
                <NativeSelectOption value="failed">未成功扫描</NativeSelectOption>
                <NativeSelectOption value="empty">空白记录</NativeSelectOption>
                <NativeSelectOption value="normalization">规范化有变化</NativeSelectOption>
                {flags.map((flag) => (
                  <NativeSelectOption key={flag}>{flag}</NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
            <DataGridScrollRegion
              label="Unicode 逐条诊断列表，可滚动查看"
              focusable={rows.length > 0}
              className="max-h-[32rem]"
            >
              <DataGridRecords
                unwrapped
                aria-label="Unicode 逐条诊断"
                className="w-full text-left text-xs"
                records={rows.slice(0, limit).map((row, __gridIndex) => {
                  return {
                    id: String(row.record.key),
                    cells: [
                      <DataGridHead
                        scope="row"
                        className="text-foreground h-auto max-w-48 border-b p-2 font-normal break-all"
                      >
                        {row.record.file}:{row.record.line}
                        <p className="text-muted-foreground">
                          {row.record.id ?? "无 ID"} · {row.record.group ?? "未分组"}
                        </p>
                      </DataGridHead>,
                      <DataGridCell className="border-b p-2 font-mono">
                        {row.status === "ok" ? `${row.characters} / ${row.bytes}` : "—"}
                      </DataGridCell>,
                      <DataGridCell className="max-w-80 border-b p-2 break-all">
                        {row.status !== "ok" ? (
                          row.status === "invalid" ? (
                            row.record.error
                          ) : row.status === "too-long" ? (
                            "单条超过 64,000 单元"
                          ) : (
                            "整批扫描预算不足，未扫描"
                          )
                        ) : (
                          <>
                            {Object.entries(row.flags)
                              .map(([flag, count]) => `${flag} ×${count}`)
                              .join(" · ") || (row.empty ? "空白" : "无标记")}
                            <p className="text-muted-foreground mt-1">
                              {row.positions
                                .map((position) => `${visibleCharacter(position.character)} @${position.offset}`)
                                .join("；")}
                            </p>
                          </>
                        )}
                      </DataGridCell>,
                      <DataGridCell className="border-b p-2">{row.changed.join(" / ") || "—"}</DataGridCell>,
                      <DataGridCell className="border-b p-2">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={row.record.text === null || row.status === "too-long"}
                          onClick={() => onInspect(row.record.text ?? "")}
                        >
                          检查原文
                        </Button>
                      </DataGridCell>,
                    ],
                    renderRow: (__gridCells: DataGridRowContent) => <DataGridRow>{__gridCells}</DataGridRow>,
                  };
                })}
                header={
                  <>
                    <DataGridHeader>
                      <DataGridRow>
                        {["来源 / ID", "码点 / 字节", "特征与位置（UTF-16）", "规范化变化", "复核"].map((title) => (
                          <DataGridHead key={title} scope="col" className="border-b p-2 font-medium">
                            {title}
                          </DataGridHead>
                        ))}
                      </DataGridRow>
                    </DataGridHeader>
                  </>
                }
              />
            </DataGridScrollRegion>
            {rows.length > limit && (
              <Button variant="outline" size="sm" onClick={() => setLimit(limit + 50)}>
                再显示 50 条
              </Button>
            )}
          </section>
          <section className="bg-card space-y-4 rounded-xl border p-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold">字符分布 · 按出现次数前 500 个码点</h2>
              <label className="flex items-center gap-2 text-xs">
                <Checkbox checked={onlyFeatures} onCheckedChange={(event) => setOnlyFeatures(event === true)} />
                仅显示特征字符
              </label>
            </div>
            <DataGridScrollRegion
              label="Unicode 字符分布列表，可滚动查看"
              focusable={distributionRows.length > 0}
              className="max-h-72"
            >
              <DataGridRecords
                unwrapped
                aria-label="Unicode 字符分布"
                className="w-full text-left text-xs"
                records={distributionRows.map((entry, __gridIndex) => {
                  return {
                    id: String(entry.character),
                    cells: [
                      <DataGridHead scope="row" className="text-foreground h-auto border-b p-2 font-mono font-normal">
                        {visibleCharacter(entry.character)}
                      </DataGridHead>,
                      <DataGridCell className="border-b p-2 font-mono">
                        U+{entry.character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}
                      </DataGridCell>,
                      <DataGridCell className="border-b p-2">{entry.count}</DataGridCell>,
                      <DataGridCell className="border-b p-2">{entry.documents}</DataGridCell>,
                      <DataGridCell className="border-b p-2">{entry.flags.join(" · ") || "—"}</DataGridCell>,
                    ],
                    renderRow: (__gridCells: DataGridRowContent) => <DataGridRow>{__gridCells}</DataGridRow>,
                  };
                })}
                header={
                  <>
                    <DataGridHeader>
                      <DataGridRow>
                        {["字符", "码点", "出现次数", "涉及记录", "特征"].map((title) => (
                          <DataGridHead key={title} scope="col" className="border-b p-2 font-medium">
                            {title}
                          </DataGridHead>
                        ))}
                      </DataGridRow>
                    </DataGridHeader>
                  </>
                }
              />
            </DataGridScrollRegion>
          </section>
        </>
      )}
    </div>
  );
}

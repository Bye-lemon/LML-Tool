import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { scheduleDebounced } from "@/lib/pacing";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DataGridCaption,
  DataGridHeader,
  DataGridRow,
  DataGridHead,
  DataGridCell,
  DataGridScrollRegion,
} from "@/components/ui/data-grid";
import { Input } from "@/components/ui/input";
import { useEffect, useState } from "react";
import { encodeTokens } from "@/lib/tauri-commands";
import type { TokenizerInfo, TokenResult } from "@/types/nlp";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Download } from "@/components/ui/fluent-icons";
import { HelpTooltip } from "@/components/ui/tooltip";
import { downloadNlpJson, tokenizerReport } from "@/lib/nlp-tokenizer-report";
import { Card } from "@/components/ui/card";

type Row = { model: string; result?: TokenResult; error?: string };
export function TokenizerComparison({
  text,
  cached,
  special,
}: {
  text: string;
  cached: TokenizerInfo[];
  special: boolean;
}) {
  const [chosen, setChosen] = useState<string[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(() => cached.length >= 2 && new TextEncoder().encode(text).length <= 65536);
  const [range, setRange] = useState<{ start: number; end: number } | null>(null);
  const [limit, setLimit] = useState(200);
  const [budget, setBudget] = useState(128);
  const [view, setView] = useState<"text" | "pieces" | "ids">("text");
  const models = chosen.length ? chosen : cached.slice(0, 2).map((item) => item.model);
  const key = models.join("\n");
  const tooLarge = new TextEncoder().encode(text).length > 65536;
  const [previousInput, setPreviousInput] = useState({ key, text, special });
  if (previousInput.key !== key || previousInput.text !== text || previousInput.special !== special) {
    setPreviousInput({ key, text, special });
    setRows([]);
    setRange(null);
    setLimit(200);
    setBusy(models.length >= 2 && !tooLarge);
  }
  useEffect(() => {
    let cancelled = false;
    if (key.split("\n").length < 2 || tooLarge) {
      return;
    }
    const cancelScheduled = scheduleDebounced(() => {
      void Promise.all(
        key.split("\n").map(async (model): Promise<Row> => {
          try {
            return { model, result: await encodeTokens(model, text, special) };
          } catch (error) {
            return { model, error: String(error) };
          }
        }),
      ).then((values) => {
        if (!cancelled) {
          setRows(values);
          setBusy(false);
        }
      });
    }, 300);
    return () => {
      cancelled = true;
      cancelScheduled();
    };
  }, [key, text, special, tooLarge]);
  const chars = Array.from(text).length;
  const counts = rows.flatMap((row) => (row.result ? [row.result.tokens.length] : []));
  const minCount = counts.length ? Math.min(...counts) : 0;
  return (
    <Card as="section" className="mt-4 space-y-4 p-4" aria-label="多 Tokenizer 对比">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold">分词器对比</h2>
          <HelpTooltip label="分词器对比说明">
            选择最多 4 个已缓存的分词器，使用上方同一份文本及特殊 Token 设置。点击一个
            Token，在其他模型中同步高亮对应原文位置。
          </HelpTooltip>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !rows.some((row) => row.result)}
          onClick={() => downloadNlpJson("tokenizer-comparison.json", tokenizerReport(text, special, rows, cached))}
        >
          <Download className="size-4" />
          导出对比 JSON
        </Button>
      </div>
      {models.length < 2 && (
        <Alert role="note">
          <AlertDescription>请在资产中心的模型仓库中准备至少两个分词器，再从本页缓存列表中选择。</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap gap-3">
        {cached.map((item) => (
          <label
            key={item.model}
            className={`flex max-w-full items-center gap-2 rounded-md border px-3 py-2 text-sm ${models.includes(item.model) ? "bg-muted/50 border-foreground/40" : ""}`}
          >
            <Checkbox
              checked={models.includes(item.model)}
              disabled={!models.includes(item.model) && models.length >= 4}
              onCheckedChange={(e) => {
                if (!(e === true) && models.length === 1) return;
                setChosen(e === true ? [...models, item.model] : models.filter((id) => id !== item.model));
              }}
            />
            <span className="break-all">{item.model}</span>
          </label>
        ))}
      </div>
      {tooLarge && (
        <Alert variant="destructive">
          <AlertDescription>比较输入上限为 64 KiB，请缩短输入。</AlertDescription>
        </Alert>
      )}
      {busy && (
        <p role="status" className="text-muted-foreground text-sm">
          正在对比分词结果…
        </p>
      )}
      {!!rows.length && (
        <DataGridScrollRegion label="分词统计对比，可横向滚动" axis="horizontal">
          <DataGridRecords
            unwrapped
            aria-label="分词统计对比"
            className="w-full text-left text-sm"
            records={rows.map((row, __gridIndex) => {
              return {
                id: String(row.model),
                cells: [
                  <DataGridHead scope="row" className="h-auto p-2 font-medium">
                    {row.model}
                  </DataGridHead>,
                  <DataGridCell>{row.result?.tokens.length ?? "失败"}</DataGridCell>,
                  <DataGridCell>
                    {row.result?.tokens.length ? (chars / row.result.tokens.length).toFixed(2) : "—"}
                  </DataGridCell>,
                  <DataGridCell>
                    <div className="flex items-center gap-2">
                      <span className="font-mono">
                        {row.result && minCount > 0 ? `${(row.result.tokens.length / minCount).toFixed(2)}×` : "—"}
                      </span>
                      {row.result && minCount > 0 && (
                        <span className="bg-muted h-1.5 w-16 overflow-hidden rounded-full" aria-hidden="true">
                          <span
                            className="bg-primary block h-full"
                            style={{ width: `${(row.result.tokens.length / Math.max(...counts)) * 100}%` }}
                          />
                        </span>
                      )}
                    </div>
                  </DataGridCell>,
                  <DataGridCell className="max-w-80 p-2 text-xs break-all">
                    {row.result
                      ? row.result.tokens
                          .flatMap((token, index) =>
                            token.special ? [`#${index} / ${token.id} / ${JSON.stringify(token.token)}`] : [],
                          )
                          .join("；") || "无"
                      : "—"}
                  </DataGridCell>,
                ],
                renderRow: (__gridCells: DataGridRowContent) => (
                  <DataGridRow className="border-b">{__gridCells}</DataGridRow>
                ),
              };
            })}
            header={
              <>
                <DataGridCaption className="sr-only">分词统计对比</DataGridCaption>
                <DataGridHeader>
                  <DataGridRow className="border-b">
                    <DataGridHead scope="col" className="p-2">
                      模型
                    </DataGridHead>
                    <DataGridHead scope="col">Tokens</DataGridHead>
                    <DataGridHead scope="col">字符 / Token</DataGridHead>
                    <DataGridHead scope="col">相对最少 Token 数</DataGridHead>
                    <DataGridHead scope="col">特殊 Token（位置 / ID / 词片段）</DataGridHead>
                  </DataGridRow>
                </DataGridHeader>
              </>
            }
          />
        </DataGridScrollRegion>
      )}
      {!!rows.length && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex flex-wrap items-center gap-2 text-sm">
            预览前 N 个 Token 覆盖的原文
            <Input
              aria-label="Token 预算"
              type="number"
              min={1}
              max={65536}
              value={budget}
              onChange={(e) => setBudget(Math.max(1, Math.min(65536, Number(e.target.value) || 1)))}
              className="bg-background w-24 rounded border px-2 py-1"
            />
          </label>
          <div className="flex gap-1" role="group" aria-label="对比分词显示方式">
            {(
              [
                ["text", "原文"],
                ["pieces", "词片段"],
                ["ids", "Token IDs"],
              ] as const
            ).map(([value, label]) => (
              <Button
                key={value}
                size="sm"
                variant={view === value ? "secondary" : "ghost"}
                aria-pressed={view === value}
                onClick={() => setView(value)}
              >
                {label}
              </Button>
            ))}
          </div>
        </div>
      )}
      {range && (
        <p className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm">
          已选原文 [{range.start}, {range.end})：
          <span className="text-foreground font-mono">{JSON.stringify(text.slice(range.start, range.end))}</span>
          <Button size="sm" variant="ghost" onClick={() => setRange(null)}>
            清除高亮
          </Button>
        </p>
      )}
      <div className="responsive-cards items-start">
        {rows.map((row) => (
          <article key={row.model} className="min-w-0 space-y-3 rounded-lg border p-3">
            <h3 className="font-mono text-sm font-semibold break-all">{row.model}</h3>
            {row.error && (
              <Alert variant="destructive">
                <AlertDescription>{row.error}</AlertDescription>
              </Alert>
            )}
            {row.result && (
              <>
                <div className="max-h-[50dvh] overflow-auto leading-8">
                  {row.result.tokens.slice(0, limit).map((token, index) => {
                    const selected = range && token.end > range.start && token.start < range.end;
                    const label =
                      view === "ids"
                        ? String(token.id)
                        : view === "pieces" || token.special
                          ? token.token
                          : text.slice(token.start, token.end) || token.token;
                    return (
                      <Button
                        variant="ghost"
                        size="bare"
                        type="button"
                        key={index}
                        aria-label={label}
                        tooltip={`#${index} · ID ${token.id} · [${token.start}, ${token.end})${token.special ? " · 特殊 Token" : ""}`}
                        aria-pressed={!!selected}
                        onClick={() => setRange({ start: token.start, end: token.end })}
                        className={`mr-1 rounded border px-1 font-mono text-xs whitespace-pre-wrap ${selected ? "bg-primary text-primary-foreground" : index % 2 ? "bg-muted" : "bg-background"}`}
                      >
                        {label}
                      </Button>
                    );
                  })}
                </div>
                <p className="text-muted-foreground text-xs">
                  显示 {Math.min(limit, row.result.tokens.length)} / {row.result.tokens.length} 个 Tokens
                </p>
                <details>
                  <summary className="cursor-pointer text-xs">
                    前 {budget} Tokens 覆盖的原文（包含特殊 Token 计数）
                  </summary>
                  <pre className="mt-2 max-h-32 overflow-auto text-xs whitespace-pre-wrap">
                    {text.slice(
                      0,
                      row.result.tokens.slice(0, budget).reduce((end, token) => Math.max(end, token.end), 0),
                    )}
                  </pre>
                </details>
              </>
            )}
          </article>
        ))}
      </div>
      {rows.some((row) => (row.result?.tokens.length ?? 0) > limit) && (
        <Button variant="outline" onClick={() => setLimit(limit + 200)}>
          再显示 200 个 Tokens
        </Button>
      )}
    </Card>
  );
}

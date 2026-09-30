/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- Keyboard access to scrollable evidence previews. */
import { useEffect, useRef } from "react";
import { TraceLoading } from "./TraceLoading";
import { useQuery } from "@tanstack/react-query";
import { Crosshair, X } from "lucide-react";
import { traceApi } from "@/lib/agent-trace/api";
import { count, dateTime, duration, kindLabels, statusLabels } from "@/lib/agent-trace/metrics";
import type { TraceMoment } from "@/lib/generated/ipc-types";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export function TraceInspector({
  sessionId,
  revision,
  selected,
  onEvidence,
  onClose,
  onReview,
  embedded = false,
}: {
  sessionId: string;
  revision: string;
  selected: TraceMoment | null;
  onEvidence: (line: number) => void;
  onClose: () => void;
  onReview?: (line: number) => void;
  embedded?: boolean;
}) {
  const tool = useQuery({
    queryKey: ["agent-trace", "tool", sessionId, selected?.line],
    queryFn: () => traceApi.tool(sessionId, selected!.line),
    enabled: selected?.kind === "tool",
    retry: false,
  });
  const lastRevision = useRef(revision);
  const refresh = tool.refetch;
  useEffect(() => {
    if (lastRevision.current === revision) return;
    lastRevision.current = revision;
    if (selected?.kind === "tool") void refresh();
  }, [revision, refresh, selected?.kind]);
  const row = (label: string, value: string) => (
    <div className="flex justify-between gap-3">
      <dt className="text-muted-foreground shrink-0">{label}</dt>
      <dd className="min-w-0 text-right break-all">{value}</dd>
    </div>
  );
  return (
    <aside className={embedded ? "min-w-0" : "trace-inspector bg-card rounded-lg border p-3"} aria-label="调用详情">
      {!embedded && (
        <div className="mb-4 flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <Crosshair className="size-4" />
            调用详情
          </h3>
          <Button variant="ghost" size="icon" className="size-8" aria-label="收起调用详情" onClick={onClose}>
            <X className="size-4" />
          </Button>
        </div>
      )}
      {!selected ? (
        <p className="text-muted-foreground py-8 text-sm">选择时间轴或事件列表中的记录，查看参数、结果和原始证据。</p>
      ) : (
        <>
          <h4 className="mb-2 text-sm font-semibold break-all">{selected.label}</h4>
          {onReview && (
            <Button variant="outline" size="sm" className="mb-2" onClick={() => onReview(selected.line)}>
              分析此事件
            </Button>
          )}
          {selected.status && (
            <Badge variant={selected.status === "failed" ? "destructive" : "secondary"}>
              {statusLabels[selected.status] ?? selected.status}
              {tool.data?.exitCode != null && ` · exit ${tool.data.exitCode}`}
            </Badge>
          )}
          <dl className="my-4 space-y-2 text-xs">
            {row("类型", kindLabels[selected.kind] ?? selected.kind)}
            {row("Turn", selected.turnId || "未归因")}
            {row("开始时间", dateTime(selected.start))}
            {row(
              "耗时",
              selected.kind === "tool" && selected.start != null && selected.end != null
                ? duration(selected.end - selected.start)
                : "未记录请求区间",
            )}
            {selected.tokens &&
              row("输入 / 输出", `${count(selected.tokens.input)} / ${count(selected.tokens.output)}`)}
            {selected.contextTokens != null && row("请求输入", count(selected.contextTokens))}
          </dl>
          {tool.isFetching && tool.data && (
            <p role="status" className="text-muted-foreground py-3 text-xs">
              正在更新调用详情…
            </p>
          )}
          {selected.kind === "tool" && !tool.data && tool.isFetching && <TraceLoading label="读取调用详情" />}
          {selected.kind === "tool" && tool.error && (
            <div role="alert" className="text-destructive text-xs">
              {String(tool.error)}
              <Button size="sm" variant="ghost" onClick={() => void tool.refetch()}>
                重试
              </Button>
            </div>
          )}
          {selected.kind === "tool" && (
            <Tabs key={selected.id} defaultValue="result">
              <TabsList className="w-full">
                <TabsTrigger value="result">结果</TabsTrigger>
                <TabsTrigger value="arguments">参数</TabsTrigger>
              </TabsList>
              {tool.data &&
                [
                  { key: "result", label: "工具结果", text: tool.data.result || "尚无结果或日志未保留文本输出" },
                  { key: "arguments", label: "调用参数", text: tool.data.arguments || "未记录参数" },
                ].map((item) => (
                  <TabsContent key={item.key} value={item.key}>
                    <pre
                      aria-label={item.label}
                      tabIndex={0}
                      role="region"
                      className="focus-windows bg-background max-h-96 overflow-auto rounded border p-3 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap"
                    >
                      {item.text}
                    </pre>
                  </TabsContent>
                ))}
            </Tabs>
          )}
          {tool.data?.truncated && <p className="text-warning mt-3 text-xs">参数或结果预览已截断，请查看原始事件。</p>}
          <h4 className="mt-4 text-xs font-medium">原始证据</h4>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => onEvidence(selected.line)}>
              原始 L{selected.line}
            </Button>
            {selected.resultLine != null && (
              <Button variant="outline" size="sm" onClick={() => onEvidence(selected.resultLine!)}>
                结果 L{selected.resultLine}
              </Button>
            )}
          </div>
        </>
      )}
    </aside>
  );
}

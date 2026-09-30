/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- Scrollable trace regions need keyboard scrolling. */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Copy } from "lucide-react";
import { traceApi } from "@/lib/agent-trace/api";
import { copyTextToClipboard } from "@/lib/feedback";
import { count } from "@/lib/agent-trace/metrics";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogBody,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

export function TraceEvidenceDialog({
  sessionId,
  line,
  sessionLabel,
  onClose,
}: {
  sessionId: string;
  line: number;
  sessionLabel?: string;
  onClose: () => void;
}) {
  const [offset, setOffset] = useState(0);
  const query = useQuery({
    queryKey: ["agent-trace", "evidence", sessionId, line, offset],
    queryFn: () => traceApi.evidence(sessionId, line, offset),
    staleTime: 0,
    retry: false,
  });
  const data = query.data;
  let shown = data?.text ?? "";
  if (data && offset === 0 && !data.truncated) {
    try {
      shown = JSON.stringify(JSON.parse(data.text), null, 2);
    } catch {
      /* preserve malformed source evidence */
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="workspace">
        <DialogHeader>
          <DialogTitle>原始事件 · L{line}</DialogTitle>
          <DialogDescription>
            <span className="text-foreground block">来源会话：{sessionLabel || sessionId}</span>
            <span className="block">原始内容只在本机读取。这里可能包含提示词、源代码、路径及凭证。</span>
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          {query.isFetching && (
            <div className="flex items-center gap-2 text-sm">
              <Spinner size="sm" />
              读取原始证据…
            </div>
          )}
          {query.error && (
            <div role="alert" className="text-destructive flex flex-wrap items-center gap-2 text-sm">
              {String(query.error)}
              <Button variant="outline" size="sm" disabled={query.isFetching} onClick={() => void query.refetch()}>
                重试读取证据
              </Button>
            </div>
          )}
          {data && (
            <>
              <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-3 text-xs">
                <span>
                  字节 {count(offset)}–{count(Math.min(offset + 128 * 1024, data.totalBytes))} /{" "}
                  {count(data.totalBytes)}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void copyTextToClipboard(data.text, { successMessage: "已复制原始事件" })}
                >
                  <Copy className="size-3.5" />
                  复制当前内容
                </Button>
              </div>
              <pre
                aria-label={`原始事件内容 L${line}`}
                className="focus-windows bg-muted/30 max-h-[60vh] overflow-auto rounded-lg border p-4 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap"
                role="region"
                tabIndex={0}
              >
                {shown}
              </pre>
              {(data.truncated || offset > 0) && (
                <div className="flex items-center justify-between gap-3">
                  <p className="text-muted-foreground text-xs">
                    超大事件按 128 KiB 分页；翻页处可能跨越 UTF-8 字符边界。
                  </p>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={offset === 0 || query.isFetching}
                      onClick={() => setOffset((n) => Math.max(0, n - 128 * 1024))}
                    >
                      上一段
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!data.truncated || query.isFetching}
                      onClick={() => setOffset((n) => n + 128 * 1024)}
                    >
                      下一段
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

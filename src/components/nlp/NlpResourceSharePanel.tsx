import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { downloadBlob } from "@/lib/browser-download";
import { clearNlpSelection, getNlpResourceSnapshot, useNlpResources } from "@/lib/nlp-resources";
import { NLP_TOOLS, restoreNlpTransfer, transferNlpText, useNlpWorkspace } from "@/lib/nlp-workspace";
import { ArrowRight, Check, Copy, Download, History } from "@/components/ui/fluent-icons";
import { useEffect, useMemo, useRef, useState } from "react";

/** Content for the shared application resource dialog. The host owns focus capture and the shortcut. */
export function NlpResourceSharePanel({ onShared }: { onShared?: () => void }) {
  const snapshot = useNlpResources();
  const { history } = useNlpWorkspace(snapshot.ownerPath || "/nlp");
  const availableHistory = history.filter((entry) => NLP_TOOLS.some((tool) => tool.path === entry.target));
  const resources = snapshot.selection ? [snapshot.selection, ...snapshot.resources] : snapshot.resources;
  const [resourceId, setResourceId] = useState(resources[0]?.id ?? "");
  const resource = resources.find((item) => item.id === resourceId) ?? resources[0];
  const [target, setTarget] = useState<string>(
    NLP_TOOLS.find((tool) => tool.path !== snapshot.ownerPath)?.path ?? "/nlp",
  );
  const [targetSlot, setTargetSlot] = useState<"primary" | "secondary">("primary");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const counters = useRef({ copy: 0, lifecycle: 0 });
  const value = useMemo(() => {
    try {
      return { text: resource?.getText() ?? "", error: "", revision: snapshot.revision };
    } catch (error) {
      return { text: "", error: error instanceof Error ? error.message : String(error), revision: snapshot.revision };
    }
  }, [resource, snapshot.revision]);
  const [previousValue, setPreviousValue] = useState({ id: resource?.id, text: value.text });
  if (previousValue.id !== resource?.id || previousValue.text !== value.text) {
    setPreviousValue({ id: resource?.id, text: value.text });
    setCopied(false);
    setError("");
  }
  useEffect(() => {
    const committedCounters = counters.current;
    const revision = ++committedCounters.lifecycle;
    const capturedSelection = getNlpResourceSnapshot().selection;
    return () => {
      committedCounters.copy++;
      // StrictMode replays mount effects; release only after an actual panel close.
      queueMicrotask(() => {
        if (revision === committedCounters.lifecycle && getNlpResourceSnapshot().selection === capturedSelection)
          clearNlpSelection();
      });
    };
  }, [counters]);
  useEffect(() => {
    counters.current.copy++;
  }, [resource?.id, value.text, counters]);
  const slot = target === "/nlp/diff" || target === "/nlp/embedding" ? targetSlot : "primary";
  const targetLabel = NLP_TOOLS.find((tool) => tool.path === target)?.label ?? target;
  function share() {
    if (!resource || value.error) return;
    try {
      transferNlpText(value.text, resource.source, target, slot);
      window.location.hash = target;
      onShared?.();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    }
  }
  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <label htmlFor="nlp-share-resource" className="text-sm font-medium">
          当前页面资源
        </label>
        <NativeSelect
          id="nlp-share-resource"
          className="bg-background w-full rounded-md border p-2.5 text-sm"
          value={resource?.id ?? ""}
          disabled={!resources.length}
          onChange={(event) => setResourceId(event.target.value)}
        >
          {!resources.length && <NativeSelectOption value="">当前页面没有可分享的 NLP 资源</NativeSelectOption>}
          {resources.map((item) => (
            <NativeSelectOption key={item.id} value={item.id}>
              {item.source}
              {item.kind === "json" ? " · JSON" : ""}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <p className="text-muted-foreground text-xs">
          {resource?.description || "选择当前页输入、分析结果或打开窗口前选中的可见文本。"}
        </p>
        {snapshot.selectionNotice && (
          <Alert>
            <AlertDescription>{snapshot.selectionNotice}</AlertDescription>
          </Alert>
        )}
      </div>
      {resource && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="nlp-share-preview" className="text-xs font-medium">
              资源预览
            </label>
            <span className="text-muted-foreground text-xs">
              {value.text.length.toLocaleString()} UTF-16 单元{value.text.length > 5000 ? " · 仅预览前 5,000 单元" : ""}
            </span>
          </div>
          <Textarea
            id="nlp-share-preview"
            readOnly
            value={value.text.slice(0, 5000)}
            className="max-h-52 min-h-28 font-mono text-xs"
          />
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="ghost"
              disabled={!!value.error}
              onClick={async () => {
                const revision = ++counters.current.copy;
                setError("");
                setCopied(false);
                try {
                  await navigator.clipboard.writeText(value.text);
                  if (counters.current.copy === revision) setCopied(true);
                } catch {
                  if (counters.current.copy === revision) setError("复制失败；可选中预览手动复制，或导出完整资源。");
                }
              }}
            >
              {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              {copied ? "已复制完整资源" : "复制完整资源"}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={!!value.error}
              onClick={() => {
                setError("");
                try {
                  downloadBlob(
                    new Blob([value.text], {
                      type: resource.kind === "json" ? "application/json" : "text/plain;charset=utf-8",
                    }),
                    resource.filename ?? (resource.kind === "json" ? "nlp-resource.json" : "nlp-resource.txt"),
                  );
                } catch {
                  setError("导出失败，请重试或复制完整资源。");
                }
              }}
            >
              <Download className="size-3.5" />
              导出完整资源
            </Button>
          </div>
        </div>
      )}
      <div className="responsive-fields">
        <div className="space-y-2">
          <label htmlFor="nlp-share-target" className="text-sm font-medium">
            目标工具
          </label>
          <NativeSelect
            id="nlp-share-target"
            className="bg-background w-full rounded-md border p-2.5 text-sm"
            value={target}
            onChange={(event) => setTarget(event.target.value)}
          >
            {NLP_TOOLS.map((tool) => (
              <NativeSelectOption key={tool.path} value={tool.path}>
                {tool.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-2">
          <label htmlFor="nlp-share-slot" className="text-sm font-medium">
            输入位置
          </label>
          <NativeSelect
            id="nlp-share-slot"
            className="bg-background w-full rounded-md border p-2.5 text-sm"
            value={slot}
            onChange={(event) => setTargetSlot(event.target.value as "primary" | "secondary")}
            disabled={target !== "/nlp/diff"}
          >
            <NativeSelectOption value="primary">
              {target === "/nlp/diff" ? "输入 A" : target === "/nlp/embedding" ? "逐行语料" : "主输入"}
            </NativeSelectOption>
            {target === "/nlp/diff" && <NativeSelectOption value="secondary">输入 B</NativeSelectOption>}
            {target === "/nlp/embedding" && <NativeSelectOption value="secondary">Query</NativeSelectOption>}
          </NativeSelect>
        </div>
      </div>
      {(error || value.error) && (
        <Alert variant="destructive">
          <AlertDescription>{error || value.error}</AlertDescription>
        </Alert>
      )}
      <div className="space-y-2 border-t pt-4">
        <Button className="w-full" disabled={!resource || !!value.error} onClick={share}>
          <ArrowRight className="size-4" />
          共享到{targetLabel}
          {target === "/nlp/diff" ? ` · ${slot === "primary" ? "A" : "B"}` : ""}
        </Button>
        <p className="text-muted-foreground text-xs">
          仅替换所选目标输入；其他工具保留自己的文本。选择的完整资源会用于共享，预览截断不影响结果。
        </p>
      </div>
      <details className="border-t pt-3">
        <summary className="flex cursor-pointer items-center gap-2 text-sm">
          <History className="size-4" />
          最近共享记录 · {availableHistory.length}
        </summary>
        <p className="text-muted-foreground my-3 text-xs">
          仅保留本次应用会话的最近 8 条共享；恢复至该记录的原目标工具及输入位置。
        </p>
        <div className="max-h-52 space-y-2 overflow-auto">
          {availableHistory.map((entry) => (
            <div
              key={entry.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-xs"
            >
              <span className="min-w-0 break-all">
                {entry.time} · {entry.source} →{" "}
                {NLP_TOOLS.find((tool) => tool.path === entry.target)?.label ?? entry.target} ·{" "}
                {entry.target === "/nlp/diff" ? `输入 ${entry.targetSlot === "secondary" ? "B" : "A"} · ` : ""}
                {entry.text.length.toLocaleString()} UTF-16
              </span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  restoreNlpTransfer(entry.id);
                  window.location.hash = entry.target;
                  onShared?.();
                }}
              >
                恢复至原目标
              </Button>
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}

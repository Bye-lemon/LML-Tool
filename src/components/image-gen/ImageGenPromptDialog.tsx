import { Textarea } from "@/components/ui/textarea";
import { useMemo, useState } from "react";
import { imageGenInputs } from "@/lib/image-gen-inputs";
import type { QueuedImageTask } from "@/lib/image-gen-queue";
import { ImageGenInputsPanel } from "./ImageGenInputsDialog";
import { BACKGROUND_OPTIONS, QUALITY_OPTIONS } from "./imageGenConstants";
import { Copy, FileText } from "@/components/ui/fluent-icons";
import { Dialog, DialogContent, DialogBody, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { copyTextToClipboard } from "@/lib/feedback";

export function ImageGenPromptDialog({
  open,
  onOpenChange,
  prompt,
  revisedPrompt,
  title = "图片提示词",
  task,
  busy = false,
  onEditInput,
}: {
  open: boolean;
  onOpenChange: (value: boolean) => void;
  prompt: string;
  revisedPrompt?: string | null;
  title?: string;
  task?: QueuedImageTask;
  busy?: boolean;
  onEditInput?: (path: string) => Promise<boolean>;
}) {
  const inputs = useMemo(() => (task ? imageGenInputs(task) : []), [task]);
  const request = task?.request.request;
  const [revised, setRevised] = useState(false);
  const text = revised && revisedPrompt ? revisedPrompt : prompt;
  return (
    <Dialog
      open={open}
      busy={busy}
      onOpenChange={(value) => {
        if (!value) setRevised(false);
        onOpenChange(value);
      }}
    >
      <DialogContent
        size={inputs.length ? "workspace" : "large"}
        className="@container/prompt h-[min(42rem,85dvh)]"
        aria-describedby={undefined}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DialogBody
          className={`grid gap-4 space-y-0 @min-[48rem]/prompt:overflow-hidden ${inputs.length ? "grid-rows-2 @min-[48rem]/prompt:grid-cols-2 @min-[48rem]/prompt:grid-rows-1" : ""}`}
        >
          <div className="flex min-h-56 min-w-0 flex-col gap-3 @min-[48rem]/prompt:min-h-0">
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {revisedPrompt && (
                <>
                  <Button
                    size="sm"
                    variant={revised ? "ghost" : "secondary"}
                    aria-pressed={!revised}
                    onClick={() => setRevised(false)}
                  >
                    原始提示词
                  </Button>
                  <Button
                    size="sm"
                    variant={revised ? "secondary" : "ghost"}
                    aria-pressed={revised}
                    onClick={() => setRevised(true)}
                  >
                    调整后提示词
                  </Button>
                </>
              )}
              <span className="text-muted-foreground mr-auto text-xs">
                {Array.from(text).length.toLocaleString()} 字符
              </span>
              <Button size="sm" variant="outline" onClick={() => void copyTextToClipboard(text)}>
                <Copy className="h-4 w-4" />
                复制全文
              </Button>
            </div>
            <Textarea
              readOnly
              aria-label={revised && revisedPrompt ? "完整调整后提示词" : "完整提示词"}
              value={text}
              className="bg-muted/30 focus-windows min-h-0 w-full flex-1 resize-none overflow-y-auto overscroll-contain rounded-lg border p-4 text-sm leading-relaxed [overflow-wrap:anywhere]"
            />
            {request && (
              <details className="max-h-40 shrink-0 overflow-y-auto rounded-lg border p-3 text-xs">
                <summary className="cursor-pointer">生成参数</summary>
                <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
                  {[
                    ["服务", request.service_id],
                    ["模型", request.model ?? "未记录（使用服务配置）"],
                    ["模式", task?.request.mode === "edit" ? "修改" : "生成"],
                    ["质量", QUALITY_OPTIONS.find((item) => item.value === request.quality)?.label ?? request.quality],
                    ["比例", request.aspect_ratio === "auto" ? "自动" : request.aspect_ratio],
                    ["请求数量", `${request.count} 张`],
                    [
                      "背景",
                      BACKGROUND_OPTIONS.find((item) => item.value === (request.background ?? "auto"))?.label ??
                        request.background,
                    ],
                    ["格式", (request.output_format ?? "png").toUpperCase()],
                  ].map(([label, value]) => (
                    <div key={label} className="contents">
                      <dt className="text-muted-foreground">{label}</dt>
                      <dd className="text-right [overflow-wrap:anywhere]">{value}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            )}
          </div>
          {open && inputs.length > 0 && (
            <ImageGenInputsPanel
              key={task?.id}
              inputs={inputs}
              busy={busy}
              onEdit={
                onEditInput
                  ? (path) => {
                      void onEditInput(path).then((success) => {
                        if (success) onOpenChange(false);
                      });
                    }
                  : undefined
              }
            />
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

export function ImageGenPromptButton({ prompt, title = "完整提示词" }: { prompt: string; title?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" size="sm" className="shrink-0 self-center" onClick={() => setOpen(true)}>
        <FileText className="h-4 w-4" />
        {title}
      </Button>
      <ImageGenPromptDialog open={open} onOpenChange={setOpen} prompt={prompt} title={title} />
    </>
  );
}

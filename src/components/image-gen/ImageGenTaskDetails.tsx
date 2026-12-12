import { useState } from "react";
import { FileText } from "@/components/ui/fluent-icons";
import { Button } from "@/components/ui/button";
import { ImageGenPromptDialog } from "./ImageGenPromptDialog";
import type { QueuedImageTask } from "@/lib/image-gen-queue";

export function ImageGenTaskDetails({
  task,
  revisedPrompt,
  busy,
  onEditInput,
}: {
  task: QueuedImageTask;
  revisedPrompt?: string | null;
  busy?: boolean;
  onEditInput?: (path: string) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        className="h-8 w-8"
        aria-label="查看提示词与参数"
        tooltip="提示词、参数与输入图片"
        onClick={() => setOpen(true)}
      >
        <FileText className="h-4 w-4" />
      </Button>
      <ImageGenPromptDialog
        open={open}
        onOpenChange={setOpen}
        prompt={task.request.request.prompt}
        revisedPrompt={revisedPrompt}
        task={task}
        busy={busy}
        onEditInput={onEditInput}
      />
    </>
  );
}

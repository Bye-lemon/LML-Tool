import { useEffect, useRef, useState } from "react";
import { ArrowUp, Maximize2 } from "lucide-react";
import type { ImageGenMode } from "@/components/image-gen/imageGenTypes";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

interface ImageGenPromptBarProps {
  mode: ImageGenMode;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  requireSourceImage?: boolean;
  hasSourceImage?: boolean;
  disabled?: boolean;
  busy?: boolean;
}

const actionBtnClass = "press-feedback h-10 w-10 shrink-0 rounded-full";

function usePromptKeyboard(onSubmit: () => void, canSubmit: boolean) {
  return (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (canSubmit) onSubmit();
    }
  };
}

export function ImageGenPromptBar({
  mode,
  value,
  onChange,
  onSubmit,
  requireSourceImage,
  hasSourceImage,
  disabled,
  busy,
}: ImageGenPromptBarProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const modalTextareaRef = useRef<HTMLTextAreaElement>(null);
  const placeholder = mode === "generate" ? "描述你想生成的画面…" : "描述要如何修改图片…";
  const modalTitle = "Prompt";

  const canSubmit = !disabled && !busy && value.trim().length > 0 && !(requireSourceImage && !hasSourceImage);

  const handleSubmit = () => {
    if (!canSubmit) return;
    onSubmit();
    setModalOpen(false);
  };

  const handleKeyDown = usePromptKeyboard(handleSubmit, canSubmit);

  useEffect(() => {
    if (!modalOpen) return;
    const id = requestAnimationFrame(() => modalTextareaRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [modalOpen]);

  return (
    <>
      <div className="bg-card shrink-0 rounded-xl border p-3">
        <div className="flex items-center gap-2">
          <Textarea
            rows={2}
            placeholder={placeholder}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={disabled || busy}
            className="min-h-[52px] flex-1 resize-none border-0 bg-transparent shadow-none focus-visible:ring-0"
          />

          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="icon"
              className={actionBtnClass}
              disabled={disabled || busy}
              onClick={() => setModalOpen(true)}
              title="展开编辑"
            >
              <Maximize2 className="h-4 w-4" />
            </Button>
            <Button
              type="button"
              size="icon"
              disabled={!canSubmit}
              onClick={handleSubmit}
              className={cn(
                actionBtnClass,
                "bg-success text-success-foreground hover:bg-success/90 active:bg-success/80",
              )}
              title={mode === "generate" ? "生成" : "修改"}
            >
              <ArrowUp className="h-5 w-5" />
            </Button>
          </div>
        </div>
      </div>

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="flex max-h-[85dvh] max-w-2xl flex-col gap-4 overflow-hidden">
          <DialogHeader>
            <DialogTitle>{modalTitle}</DialogTitle>
          </DialogHeader>

          <Textarea
            ref={modalTextareaRef}
            placeholder={placeholder}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={disabled || busy}
            className="h-[min(40dvh,320px)] min-h-0 shrink resize-none overflow-y-auto [overflow-wrap:anywhere]"
          />

          <DialogFooter className="gap-2 sm:gap-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              取消
            </Button>
            <Button
              type="button"
              size="icon"
              disabled={!canSubmit}
              onClick={handleSubmit}
              className={cn(
                actionBtnClass,
                "bg-success text-success-foreground hover:bg-success/90 active:bg-success/80",
              )}
              title={mode === "generate" ? "生成" : "修改"}
            >
              <ArrowUp className="h-5 w-5" />
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

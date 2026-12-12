import { useEffect, useRef, useState } from "react";
import { ImagePlus, Pencil, Maximize2, LoaderCircle } from "@/components/ui/fluent-icons";
import type { ImageGenMode } from "@/components/image-gen/imageGenTypes";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";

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
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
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
  const modalTitle = "图片提示词";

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
        <div className="flex flex-wrap items-center gap-2">
          <Textarea
            rows={2}
            placeholder={placeholder}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={disabled || busy}
            className="min-h-[52px] min-w-0 flex-1 basis-64 resize-none border-0 bg-transparent shadow-none focus-visible:ring-0"
          />

          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="icon"
              className={actionBtnClass}
              disabled={disabled || busy}
              onClick={() => setModalOpen(true)}
              aria-label="展开编辑提示词"
              tooltip="展开编辑"
            >
              <Maximize2 className="h-4 w-4" />
            </Button>
            <Button
              type="button"
              disabled={!canSubmit}
              onClick={handleSubmit}
              tooltip={mode === "generate" ? "生成" : "修改"}
            >
              {busy ? (
                <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : mode === "generate" ? (
                <ImagePlus className="h-4 w-4" />
              ) : (
                <Pencil className="h-4 w-4" />
              )}
              {busy ? "正在提交…" : mode === "generate" ? "生成图片" : "修改图片"}
            </Button>
          </div>
        </div>
      </div>

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent size="wide">
          <DialogHeader>
            <DialogTitle>{modalTitle}</DialogTitle>
          </DialogHeader>

          <DialogBody>
            <Textarea
              ref={modalTextareaRef}
              placeholder={placeholder}
              value={value}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={disabled || busy}
              className="h-[min(40dvh,320px)] min-h-0 shrink resize-none overflow-y-auto [overflow-wrap:anywhere]"
            />
          </DialogBody>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              取消
            </Button>
            <Button
              type="button"
              disabled={!canSubmit}
              onClick={handleSubmit}
              tooltip={mode === "generate" ? "生成" : "修改"}
            >
              {busy ? (
                <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : mode === "generate" ? (
                <ImagePlus className="h-4 w-4" />
              ) : (
                <Pencil className="h-4 w-4" />
              )}
              {busy ? "正在提交…" : mode === "generate" ? "生成图片" : "修改图片"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

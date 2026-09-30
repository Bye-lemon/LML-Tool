import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { encodeFileAsBase64, syncFileReadAllowlist } from "@/lib/tauri-commands";
import type { ImageGenInput } from "@/lib/image-gen-inputs";

export function ImageGenInputsPanel({
  inputs,
  busy = false,
  onEdit,
}: {
  inputs: ImageGenInput[];
  busy?: boolean;
  onEdit?: (path: string) => void;
}) {
  const [index, setIndex] = useState(0);
  const [retry, setRetry] = useState(0);
  const [loaded, setLoaded] = useState<{ path: string; src?: string; error?: string } | null>(null);
  const input = inputs[index];
  const path = input?.path;
  const [request, setRequest] = useState({ path, retry });
  if (request.path !== path || request.retry !== retry) {
    setRequest({ path, retry });
    setLoaded(null);
  }
  useEffect(() => {
    let cancelled = false;
    if (!path) return;
    void syncFileReadAllowlist(path)
      .then(() => encodeFileAsBase64(path, true))
      .then((src) => {
        if (!cancelled) setLoaded({ path: path, src });
      })
      .catch(() => {
        if (!cancelled) setLoaded({ path: path, error: "无法读取历史附件，文件可能已被移动或删除。" });
      });
    return () => {
      cancelled = true;
    };
  }, [path, retry]);
  const current = loaded?.path === input?.path ? loaded : null;
  return (
    <section className="flex min-h-0 flex-1 flex-col gap-3" aria-label="输入图片">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 pr-8">
        <h3 className="text-sm font-medium">{input?.label}</h3>
        {input && input.kind !== "mask" && onEdit && (
          <Button disabled={busy || !current?.src} onClick={() => onEdit(input.path)}>
            进入修改模式
          </Button>
        )}
      </div>
      <div className="image-gen-checkerboard flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-xl border">
        {current?.src ? (
          // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- onError handles image decoding, not user interaction.
          <img
            src={current.src}
            alt={input.label}
            className="h-full w-full object-contain"
            onError={() => setLoaded({ path: input.path, error: "历史附件无法解码为图片。" })}
          />
        ) : current?.error ? (
          <div className="bg-background space-y-3 rounded-lg p-4">
            <p role="alert">{current.error}</p>
            <Button variant="outline" onClick={() => setRetry((value) => value + 1)}>
              重试读取
            </Button>
          </div>
        ) : (
          <p role="status" className="bg-background rounded-lg p-3">
            加载历史附件…
          </p>
        )}
      </div>
      <div className="flex max-h-28 shrink-0 flex-wrap gap-2 overflow-y-auto" role="group" aria-label="历史输入附件">
        {inputs.map((item, itemIndex) => (
          <Button
            key={`${item.kind}-${itemIndex}`}
            variant={index === itemIndex ? "secondary" : "ghost"}
            size="sm"
            aria-pressed={index === itemIndex}
            disabled={busy}
            onClick={() => setIndex(itemIndex)}
          >
            {item.label}
          </Button>
        ))}
      </div>
    </section>
  );
}

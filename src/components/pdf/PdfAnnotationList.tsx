/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- The virtualized scroll region is focusable for keyboard scrolling. */
import { Button } from "@/components/ui/button";
import { useRef } from "react";
import { useVirtualizerSnapshot } from "@/hooks/useVirtualizerSnapshot";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { AnnotationItem } from "@/pages/PdfViewerPage";

export function PdfAnnotationList({
  annotations,
  selectedIndex,
  onSelect,
}: {
  annotations: AnnotationItem[];
  selectedIndex: number;
  onSelect: (index: number) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualize = annotations.length > 50;
  const virtualizer = useVirtualizerSnapshot({
    enabled: virtualize,
    count: annotations.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 96,
    overscan: 4,
    initialRect: { width: 280, height: 320 },
    getItemKey: (index) => `${annotations[index].pageNum}-${annotations[index].id ?? index}`,
  });
  return (
    <>
      {virtualize && (
        <p id="pdf-annotation-scroll-hint" className="text-muted-foreground mb-2 text-xs">
          长列表已启用虚拟滚动；聚焦注释列表后可用方向键或 PageUp / PageDown 滚动。
        </p>
      )}
      <div
        ref={scrollRef}
        role="region"
        aria-label="PDF 注释列表，可键盘滚动"
        aria-describedby={virtualize ? "pdf-annotation-scroll-hint" : undefined}
        tabIndex={virtualize ? 0 : undefined}
        className="focus-windows h-[clamp(120px,36dvh,42rem)] min-h-[120px] overflow-auto"
      >
        <div role="list" aria-label="PDF 注释">
          <div className="relative w-full" style={virtualize ? { height: virtualizer.totalSize } : undefined}>
            {(virtualize
              ? virtualizer.virtualItems
              : annotations.map((a, index) => ({ index, key: `${a.pageNum}-${a.id ?? index}`, start: 0 }))
            ).map((row) => {
              const annotation = annotations[row.index];
              return (
                <div
                  key={row.key}
                  role="listitem"
                  aria-setsize={annotations.length}
                  aria-posinset={row.index + 1}
                  data-index={row.index}
                  ref={virtualize ? virtualizer.measureElement : undefined}
                  className={cn("w-full pr-2 pb-1.5", virtualize && "absolute top-0 left-0")}
                  style={virtualize ? { transform: `translateY(${row.start}px)` } : undefined}
                >
                  <Button
                    variant="ghost"
                    size="bare"
                    type="button"
                    className={cn(
                      "bg-card hover:border-primary/50 flex w-full flex-col items-start rounded-lg border p-2.5 text-left text-sm",
                      row.index === selectedIndex && "border-primary bg-primary/10 shadow-sm",
                    )}
                    aria-pressed={row.index === selectedIndex}
                    onClick={() => onSelect(row.index)}
                  >
                    <span className="text-muted-foreground text-xs">第 {annotation.pageNum} 页</span>
                    <Badge variant="secondary" className="mt-1 font-mono text-[10px] uppercase">
                      {annotation.subtype}
                    </Badge>
                    <span className="mt-1 max-w-full truncate text-[13px]">
                      {Array.from(annotation.contents || "（无内容）")
                        .slice(0, 48)
                        .join("")}
                      {Array.from(annotation.contents).length > 48 ? "…" : ""}
                    </span>
                  </Button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </>
  );
}

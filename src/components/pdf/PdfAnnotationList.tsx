import { Button } from "@/components/ui/button";
import { useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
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
  const virtualizer = useVirtualizer({
    enabled: virtualize,
    count: annotations.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 96,
    overscan: 4,
    initialRect: { width: 280, height: 320 },
    getItemKey: (index) => `${annotations[index].pageNum}-${annotations[index].id ?? index}`,
  });
  return (
    <div
      ref={scrollRef}
      aria-label="PDF 注释滚动列表"
      className="min-h-[120px] overflow-auto"
      style={{ height: "min(36dvh,320px)" }}
    >
      <div className="relative w-full" style={virtualize ? { height: virtualizer.getTotalSize() } : undefined}>
        {(virtualize
          ? virtualizer.getVirtualItems()
          : annotations.map((a, index) => ({ index, key: `${a.pageNum}-${a.id ?? index}`, start: 0 }))
        ).map((row) => {
          const annotation = annotations[row.index];
          return (
            <div
              key={row.key}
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
  );
}

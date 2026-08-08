import { useRef, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { StaggerListCss } from "@/components/layout/motion";
import { cn } from "@/lib/utils";

export const VIRTUAL_LIST_THRESHOLD = 50;

interface VirtualScrollListProps<T> {
  items: T[];
  estimateSize: number;
  className?: string;
  scrollClassName?: string;
  getKey: (item: T, index: number) => string;
  renderItem: (item: T, index: number) => ReactNode;
}

export function VirtualScrollList<T>({
  items,
  estimateSize,
  className,
  scrollClassName,
  getKey,
  renderItem,
}: VirtualScrollListProps<T>) {
  const parentRef = useRef<HTMLDivElement>(null);
  const virtualize = items.length > VIRTUAL_LIST_THRESHOLD;

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => estimateSize,
    overscan: 8,
    enabled: virtualize,
  });

  if (!virtualize) {
    return (
      <StaggerListCss className={className}>
        {items.map((item, index) => (
          <div key={getKey(item, index)}>{renderItem(item, index)}</div>
        ))}
      </StaggerListCss>
    );
  }

  const virtualItems = virtualizer.getVirtualItems();

  return (
    <div ref={parentRef} className={cn("overflow-auto", scrollClassName ?? "max-h-[min(70dvh,720px)]")}>
      <div className={cn("relative w-full", className)} style={{ height: virtualizer.getTotalSize() }}>
        {virtualItems.map((virtualRow) => {
          const item = items[virtualRow.index];
          return (
            <div
              key={getKey(item, virtualRow.index)}
              ref={virtualizer.measureElement}
              data-index={virtualRow.index}
              className="absolute top-0 left-0 w-full"
              style={{ transform: `translateY(${virtualRow.start}px)` }}
            >
              {renderItem(item, virtualRow.index)}
            </div>
          );
        })}
      </div>
    </div>
  );
}

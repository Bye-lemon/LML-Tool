import { useEffect, useImperativeHandle, useRef, type ReactNode, type Ref } from "react";
import { useVirtualizerSnapshot } from "@/hooks/useVirtualizerSnapshot";
import { StaggerListCss } from "@/components/layout/motion";
import { cn } from "@/lib/utils";

export const VIRTUAL_LIST_THRESHOLD = 50;
export interface VirtualScrollListHandle {
  scrollToIndex: (index: number) => void;
}

interface VirtualScrollListProps<T> {
  items: T[];
  estimateSize: number;
  className?: string;
  scrollClassName?: string;
  getKey: (item: T, index: number) => string;
  renderItem: (item: T, index: number) => ReactNode;
  controllerRef?: Ref<VirtualScrollListHandle>;
  onItemsRendered?: () => void;
}

export function VirtualScrollList<T>({
  items,
  estimateSize,
  className,
  scrollClassName,
  getKey,
  renderItem,
  controllerRef,
  onItemsRendered,
}: VirtualScrollListProps<T>) {
  const parentRef = useRef<HTMLDivElement>(null);
  const virtualize = items.length > VIRTUAL_LIST_THRESHOLD;

  const virtualizer = useVirtualizerSnapshot({
    count: items.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => estimateSize,
    getItemKey: (index) => getKey(items[index], index),
    overscan: 8,
    enabled: virtualize,
  });
  const virtualItems = virtualizer.virtualItems;
  const rangeKey = virtualItems.map((row) => row.index).join(",");
  useEffect(() => {
    onItemsRendered?.();
  }, [rangeKey, onItemsRendered]);
  useImperativeHandle(
    controllerRef,
    () => ({
      scrollToIndex(index) {
        if (!Number.isInteger(index) || index < 0 || index >= items.length) return;
        if (virtualize) virtualizer.scrollToIndex(index, { align: "start", behavior: "auto" });
        else {
          const parent = parentRef.current;
          const target = parent?.querySelector<HTMLElement>(`[data-list-index="${index}"]`);
          if (parent && target)
            parent.scrollTo({
              top: Math.max(
                0,
                parent.scrollTop + target.getBoundingClientRect().top - parent.getBoundingClientRect().top,
              ),
              behavior: "auto",
            });
        }
      },
    }),
    [items.length, virtualize, virtualizer],
  );

  if (!virtualize) {
    return (
      <div ref={parentRef} className={controllerRef ? cn("overflow-auto", scrollClassName) : undefined}>
        <StaggerListCss className={className}>
          {items.map((item, index) => (
            <div key={getKey(item, index)} data-list-index={index}>
              {renderItem(item, index)}
            </div>
          ))}
        </StaggerListCss>
      </div>
    );
  }

  return (
    <div ref={parentRef} className={cn("overflow-auto", scrollClassName ?? "max-h-[min(70dvh,720px)]")}>
      <div className={cn("relative w-full", className)} style={{ height: virtualizer.totalSize }}>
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

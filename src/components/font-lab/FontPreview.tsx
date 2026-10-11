import { layoutSvg } from "@/lib/font-lab/export";
import type { LayoutRow } from "@/lib/font-lab/types";

export function FontPreview({
  row,
  guides,
  boxes,
  label,
}: {
  row: LayoutRow;
  guides: boolean;
  boxes: boolean;
  label: string;
}) {
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(layoutSvg(row, guides, boxes))}`;
  return (
    <div className="overflow-hidden rounded-md border">
      <div className="bg-muted/30 flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-xs">
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground font-mono">
          西文基线 Δy {row.latinShift >= 0 ? "+" : ""}
          {row.latinShift.toFixed(2)} px
        </span>
      </div>
      {/* A scrollable region needs keyboard focus and scroll keys while retaining its region semantics. */}
      {/* eslint-disable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */}
      <div
        role="region"
        aria-label={`${label}预览，可用左右方向键滚动，Home 或 End 定位`}
        tabIndex={0}
        className="focus-windows overflow-x-auto bg-white"
        onKeyDown={(event) => {
          const element = event.currentTarget;
          const maxScroll = element.scrollWidth - element.clientWidth;
          if (maxScroll <= 0) return;

          const step = Math.max(48, Math.round(element.clientWidth * 0.8));
          let nextScroll: number | null = null;
          if (event.key === "ArrowRight") nextScroll = Math.min(maxScroll, element.scrollLeft + step);
          if (event.key === "ArrowLeft") nextScroll = Math.max(0, element.scrollLeft - step);
          if (event.key === "Home") nextScroll = 0;
          if (event.key === "End") nextScroll = maxScroll;

          if (nextScroll !== null && nextScroll !== element.scrollLeft) {
            event.preventDefault();
            element.scrollLeft = nextScroll;
          }
        }}
      >
        {url && <img src={url} alt={label} width={row.width} height={row.height} className="block max-w-none" />}
      </div>
      {/* eslint-enable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */}
    </div>
  );
}

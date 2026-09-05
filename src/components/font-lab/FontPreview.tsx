import { useEffect, useState } from "react";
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
  const [url, setUrl] = useState("");
  useEffect(() => {
    const next = URL.createObjectURL(new Blob([layoutSvg(row, guides, boxes)], { type: "image/svg+xml" }));
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [row, guides, boxes]);
  return (
    <div className="overflow-hidden rounded-md border">
      <div className="bg-muted/30 flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-xs">
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground font-mono">
          西文基线 Δy {row.latinShift >= 0 ? "+" : ""}
          {row.latinShift.toFixed(2)} px
        </span>
      </div>
      <div className="overflow-x-auto bg-white">
        {url && <img src={url} alt={label} width={row.width} height={row.height} className="block max-w-none" />}
      </div>
    </div>
  );
}

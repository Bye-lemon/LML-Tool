import type { Graph } from "@antv/g6";
import { Crosshair, Maximize2, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";

export function G6Controls({
  run,
  label,
  selectedId,
}: {
  run: (action: (graph: Graph) => Promise<void>) => void;
  label: string;
  selectedId?: string;
}) {
  return (
    <div className="absolute right-3 bottom-3 flex gap-1" role="group" aria-label={`${label}视图控制`}>
      <Button
        size="icon"
        variant="outline"
        aria-label={`${label}放大`}
        onClick={() => run((graph) => graph.zoomBy(1.25, false))}
      >
        <Plus className="size-4" />
      </Button>
      <Button
        size="icon"
        variant="outline"
        aria-label={`${label}缩小`}
        onClick={() => run((graph) => graph.zoomBy(0.8, false))}
      >
        <Minus className="size-4" />
      </Button>
      <Button
        size="icon"
        variant="outline"
        aria-label={`${label}适应全部节点`}
        onClick={() => run((graph) => graph.fitView({ when: "always" }, false))}
      >
        <Maximize2 className="size-4" />
      </Button>
      <Button
        size="icon"
        variant="outline"
        aria-label={`${label}定位选中节点`}
        disabled={!selectedId}
        onClick={() => {
          if (selectedId) run((graph) => graph.focusElement(selectedId, false));
        }}
      >
        <Crosshair className="size-4" />
      </Button>
    </div>
  );
}

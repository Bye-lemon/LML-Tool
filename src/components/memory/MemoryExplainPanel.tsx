import { X } from "@/components/ui/fluent-icons";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { groupDigits } from "@/lib/model-memory-params";
import type { MemoryEstimate } from "@/lib/model-memory";
import { calculationFor } from "./memory-calc";
import { Card } from "@/components/ui/card";

const quickRows = (estimate: MemoryEstimate): [string, string][] => {
  const kv = estimate.kvCache;
  const rows: [string, string][] = [];
  rows.push(["引擎", `${estimate.engine ?? "vLLM"} · 分页`]);
  if (kv.pageSize) rows.push(["页对齐", `${kv.pageSize} tokens`]);
  if (kv.layers) {
    const others = Math.max(0, (kv.otherLayers ?? 0) + (kv.stateLayers ?? 0));
    rows.push(["层结构", `${kv.layers} 层 · 全 ${kv.fullLayers ?? kv.layers}${others > 0 ? ` · 其他 ${others}` : ""}`]);
  }
  if (kv.perTokenBytes) rows.push(["每 token", `${groupDigits(kv.perTokenBytes)} B`]);

  rows.push(["权重精度", estimate.weightDtype === "auto" ? "按文件" : estimate.weightDtype.toUpperCase()]);
  rows.push(["KV 精度", kv.dtype]);
  rows.push(["张量并行", `${estimate.tensorParallel ?? 1} 卡`]);
  rows.push(["利用率", `${Math.round(estimate.utilization * 100)}%`]);
  return rows;
};

const limitsFor = (estimate: MemoryEstimate): string[] => [...estimate.notes];

const limitsEntry = (estimate: MemoryEstimate) => (
  <Dialog>
    <DialogTrigger asChild>
      <Button
        type="button"
        variant="ghost"
        size="bare"
        className="text-muted-foreground hover:text-foreground border-border/60 mt-2 flex w-full items-center justify-between border-t pt-2 text-[11.5px] hover:bg-transparent"
      >
        口径与限制
        <span aria-hidden="true" className="text-[10px]">
          ›
        </span>
      </Button>
    </DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>口径与限制</DialogTitle>
        <DialogDescription>工程估算，不是实测峰值</DialogDescription>
      </DialogHeader>
      <ul className="text-muted-foreground max-h-[52vh] list-disc space-y-1.5 overflow-auto pl-4 text-xs leading-5">
        {limitsFor(estimate).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <div className="flex justify-end">
        <DialogClose asChild>
          <Button type="button" size="sm">
            知道了
          </Button>
        </DialogClose>
      </div>
    </DialogContent>
  </Dialog>
);

/**
 * The right-hand column: a quiet reference by default, the arithmetic of one
 * row once it is selected. The panel never reflows the page, so clicking a
 * row does not move the table under the pointer.
 */
export function MemoryExplainPanel({
  estimate,
  selected,
  onClose,
}: {
  estimate: MemoryEstimate | null;
  selected: string | null;
  onClose: () => void;
}) {
  if (!estimate) {
    return (
      <Card as="div" className="border-border/70 p-3.5">
        <p className="text-muted-foreground text-xs">估算后这里显示引擎、页对齐、层结构与每 token 字节。</p>
      </Card>
    );
  }
  const calculation = selected ? calculationFor(estimate, selected) : null;
  if (calculation) {
    return (
      <Card as="div" className="border-border/70 p-3.5">
        <div className="mb-0.5 flex items-start justify-between gap-2">
          <h3 className="text-[12.5px] font-semibold">计算过程</h3>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label="关闭计算过程"
            className="text-muted-foreground hover:text-foreground size-6 rounded-sm"
          >
            <X className="size-3.5" />
          </Button>
        </div>
        {calculation.parent && (
          <Button
            type="button"
            variant="link"
            size="bare"
            onClick={() => onClose()}
            className="text-muted-foreground hover:text-foreground mb-1 text-[10.5px] font-normal no-underline hover:underline"
          >
            <span aria-hidden="true">‹</span> 返回
            {calculation.parent === "weights" ? "权重" : calculation.parent === "overhead" ? "运行时开销" : "上一级"}
          </Button>
        )}
        <p className="text-muted-foreground mb-2 text-[10.5px]">
          {calculation.title} · {calculation.subtitle}
        </p>
        <dl>
          {calculation.steps.map((step) => (
            <div key={step.label} className="border-border/60 border-b py-1.5 last:border-0">
              <dt className="text-muted-foreground text-[11px]">{step.label}</dt>
              <dd className="flex items-baseline justify-between gap-2 font-mono text-[11.5px]">
                <span className="text-foreground">{step.expression}</span>
                <span className="text-muted-foreground shrink-0">{step.value}</span>
              </dd>
            </div>
          ))}
        </dl>
        <div className="border-border mt-1 flex items-baseline justify-between border-t pt-2 font-mono text-[12.5px] font-semibold">
          <span>单卡合计</span>
          <span>{calculation.total}</span>
        </div>
        <p className="text-muted-foreground mt-2 text-[10.5px] leading-4">{calculation.note}</p>
        {limitsEntry(estimate)}
      </Card>
    );
  }
  return (
    <Card as="div" className="border-border/70 p-3.5">
      <div className="mb-1 flex items-baseline justify-between">
        <h3 className="text-[12.5px] font-semibold">口径速查</h3>
        <span className="text-muted-foreground text-[10.5px]">点构成项切换</span>
      </div>
      <dl>
        {quickRows(estimate).map(([label, value]) => (
          <div
            key={label}
            className="border-border/60 flex items-baseline justify-between gap-2 border-b py-1.5 last:border-0"
          >
            <dt className="text-muted-foreground text-xs">{label}</dt>
            <dd className="text-right font-mono text-[11.5px]">{value}</dd>
          </div>
        ))}
      </dl>
      {limitsEntry(estimate)}
    </Card>
  );
}

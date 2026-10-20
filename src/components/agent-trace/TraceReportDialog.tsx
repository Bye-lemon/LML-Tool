import { calculateTracePricing, type NativeCost } from "@/lib/agent-trace/native-pricing";
import { NativeSelect } from "@/components/ui/native-select";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogBody,
  DialogFooter,
} from "@/components/ui/dialog";
import type { TraceAnalysis } from "@/lib/generated/ipc-types";
import { collectTraceWorkbook, saveTraceWorkbook } from "@/lib/agent-trace/report-workbook";
import { exportTraceReport } from "@/lib/agent-trace/report";
import { toast } from "@/lib/toast";

export function TraceReportDialog({
  analysis,
  turnId,
  cost,
  onClose,
}: {
  analysis: TraceAnalysis;
  turnId: string | null;
  cost: NativeCost;
  onClose: () => void;
}) {
  const [mode, setMode] = useState("trace");
  const [includeFamily, setFamily] = useState(false);
  const [includePreviews, setPreviews] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  async function run() {
    setBusy(true);
    setError("");
    const abort = new AbortController();
    controller.current = abort;
    try {
      const scope = turnId ? "选定 Turn" : "全会话（不含子 Agent）";
      let saved = false;
      if (mode === "summary") saved = await exportTraceReport(analysis, scope, cost);
      else {
        const options = { includeFamily, includePreviews };
        const bundle = await collectTraceWorkbook(analysis, turnId, options, setProgress, abort.signal);
        if (abort.signal.aborted) throw new Error("导出已取消");
        setProgress("计算报告快照成本…");
        const snapshotPricing = await calculateTracePricing(bundle.analysis.summary, bundle.analysis.session);
        if (abort.signal.aborted) throw new Error("导出已取消");
        setProgress("选择报告保存位置…");
        saved = await saveTraceWorkbook(bundle, scope, options, snapshotPricing);
      }
      if (saved) {
        toast.success("报告已导出");
        onClose();
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
      controller.current = null;
      setProgress("");
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        onEscapeKeyDown={(e) => {
          if (busy) e.preventDefault();
        }}
        onPointerDownOutside={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>导出分析报告</DialogTitle>
          <DialogDescription>
            范围为{turnId ? "当前 Turn" : "当前会话"}。HTML 可以离线打开，报告交互不会执行日志中的命令。
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <label className="grid gap-2 text-sm">
            报告内容
            <NativeSelect
              className="h-9 rounded border px-2"
              value={mode}
              disabled={busy}
              onChange={(e) => setMode(e.target.value)}
            >
              <option value="trace">交互轨迹、分布与诊断链</option>
              <option value="summary">仅聚合指标</option>
            </NativeSelect>
          </label>
          {mode === "trace" && (
            <div className="space-y-3">
              <label className="flex items-start gap-2 text-sm">
                <Checkbox
                  className="mt-1"
                  checked={includeFamily}
                  disabled={busy}
                  onCheckedChange={(checked) => setFamily(checked === true)}
                />
                <span>附带整个 Agent 家族的关系与时间轴</span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <Checkbox
                  className="mt-1"
                  checked={includePreviews}
                  disabled={busy}
                  onCheckedChange={(checked) => setPreviews(checked === true)}
                />
                <span>附带工具名称、参数与结果预览</span>
              </label>
              <p
                className={
                  includePreviews
                    ? "text-warning text-xs leading-relaxed"
                    : "text-muted-foreground text-xs leading-relaxed"
                }
              >
                {includePreviews
                  ? "报告将包含日志中的工具参数与输出，可能包含路径、源代码、凭证和业务信息；分享前请检查。"
                  : "工具名称使用编号，报告保留时间、状态、用量和证据行号；不会附带参数、输出、源路径或会话标识。"}
              </p>
              <details className="text-muted-foreground text-xs">
                <summary className="cursor-pointer">导出范围与大小边界</summary>
                <p className="mt-2 leading-relaxed">
                  轨迹最多 20,000 条、诊断最多 2,000 条、工具预览最多 1,000
                  次。达到上限会在报告中显示提示；汇总统计仍覆盖完整选定范围。来源在收集期间变化会停止导出，避免混合快照。
                </p>
              </details>
            </div>
          )}
          {progress && (
            <p role="status" className="text-muted-foreground text-sm">
              {progress}
            </p>
          )}
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          {busy ? (
            <Button variant="outline" onClick={() => controller.current?.abort()}>
              取消收集
            </Button>
          ) : (
            <Button variant="outline" onClick={onClose}>
              取消
            </Button>
          )}
          <Button disabled={busy} onClick={() => void run()}>
            {busy ? "正在准备…" : "选择位置并导出"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { notifyOperationError } from "@/lib/feedback";
import {
  claimVisualTransfer,
  finishVisualTransfer,
  getPendingVisualTransfer,
  getVisualAsset,
  getVisualValue,
  refreshVisualWorkbench,
  registerVisualWorkbench,
  subscribeVisualWorkspace,
  subscribeVisualValue,
  visualValueSetter,
  type VisualWorkbench,
} from "@/lib/visual/workspace";

/** Retain a workbench's input and draft parameters across route unmounts, without serializing pixels. */
export function useVisualState<T>(tool: string, key: string, initial: T | (() => T)) {
  const [fallback] = useState(initial);
  const snapshot = useCallback(() => getVisualValue(tool, key, fallback), [tool, key, fallback]);
  const subscribe = useCallback((listener: () => void) => subscribeVisualValue(tool, key, listener), [tool, key]);
  const value = useSyncExternalStore(subscribe, snapshot, snapshot);
  const setter = useMemo(() => visualValueSetter(tool, key, fallback), [tool, key, fallback]);
  return [value, setter] as const;
}

/** Registers lazy full-resolution outputs; never adds controls to a tool's canvas or toolbar. */
export function useVisualWorkbench(workbench: VisualWorkbench) {
  const current = useRef(workbench);
  useLayoutEffect(() => {
    current.current = workbench;
  });
  const snapshot = useCallback(() => getPendingVisualTransfer(workbench.toolId), [workbench.toolId]);
  const pending = useSyncExternalStore(subscribeVisualWorkspace, snapshot, snapshot);
  useLayoutEffect(() => registerVisualWorkbench(workbench.toolId, () => current.current), [workbench.toolId]);
  useEffect(() => {
    refreshVisualWorkbench();
  }, [workbench]);
  useEffect(() => {
    if (!pending || !claimVisualTransfer(pending.id)) return;
    const input = current.current.inputs.find((item) => item.id === pending.slot);
    const asset = getVisualAsset(pending.assetId);
    void Promise.resolve()
      .then(async () => {
        if (!input || !asset || !input.accept.includes(asset.kind)) throw new Error("目标输入不支持此资源类型");
        await input.receive(asset);
        finishVisualTransfer(pending.id);
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        finishVisualTransfer(pending.id, message);
        notifyOperationError("接收图像失败", message);
      });
  }, [pending]);
}

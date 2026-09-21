import type { ReactNode } from "react";
import { WorkbenchSplit } from "@/components/ui/workbench-split";
import "./visual-workbench.css";

/** Shared resizable parameter / canvas workspace for image tools. */
export function VisualWorkbench({ children, storageKey }: { children: ReactNode; storageKey: string }) {
  return (
    <WorkbenchSplit
      storageKey={`visual-${storageKey}`}
      label="调整参数区与预览区宽度"
      defaultRatio={26}
      minFirst={320}
      minSecond={480}
      className="visual-workbench mt-4 flex-1"
    >
      {children}
    </WorkbenchSplit>
  );
}

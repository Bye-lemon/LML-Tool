import { AlertTriangle } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import type { PipMatchDto } from "@/types/toolchain";
import { PathField } from "./display";

export function PipMismatchAlert({
  pipMatch,
}: {
  pipMatch: PipMatchDto;
  hasPreferred?: boolean;
  pathApplied?: boolean;
}) {
  if (pipMatch.matched !== false) return null;

  return (
    <Alert variant="warning">
      <AlertTriangle className="h-4 w-4" />
      <AlertTitle>pip 路径可能不匹配</AlertTitle>
      <AlertDescription className="text-foreground">
        {pipMatch.pip_path || pipMatch.python_pip_path ? (
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <PathField label="PATH 中的 pip" value={pipMatch.pip_path} empty="未检测到" truncate />
            <PathField label="python -m pip" value={pipMatch.python_pip_path} empty="未检测到" truncate />
          </div>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

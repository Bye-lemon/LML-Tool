import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { PythonInstallDto } from "@/types/toolchain";
import { MonospacePath } from "./display";
import {
  ToolchainEmptyState,
  ToolchainTable,
  ToolchainTableCell,
  ToolchainTableHead,
  ToolchainTableHeaderRow,
  ToolchainTableRow,
  TableBody,
  TableHeader,
} from "./ToolchainTable";

export function PythonInstallsTable({
  installs,
  pathDefaultPython,
  pathApplied,
  applyingPath,
  onApplyPreferred,
}: {
  installs: PythonInstallDto[];
  pathDefaultPython?: string | null;
  pathApplied: boolean;
  applyingPath: string | null;
  onApplyPreferred: (path: string) => void;
}) {
  if (installs.length === 0) {
    return <ToolchainEmptyState message="未检测到 Python 安装（py -0p / where python）" />;
  }

  const pathDefaultKey = pathDefaultPython?.toLowerCase().replace(/\//g, "\\");

  return (
    <ToolchainTable scrollX={false}>
      <colgroup>
        <col className="w-[7.5rem]" />
        <col />
        <col className="w-[8.5rem]" />
        <col className="w-[6.75rem]" />
      </colgroup>
      <TableHeader>
        <ToolchainTableHeaderRow>
          <ToolchainTableHead align="left">版本</ToolchainTableHead>
          <ToolchainTableHead align="left">路径</ToolchainTableHead>
          <ToolchainTableHead align="left">状态</ToolchainTableHead>
          <ToolchainTableHead align="right">操作</ToolchainTableHead>
        </ToolchainTableHeaderRow>
      </TableHeader>
      <TableBody>
        {installs.map((item, index) => {
          const isPathDefault =
            pathDefaultKey != null &&
            item.path.toLowerCase().replace(/\//g, "\\") === pathDefaultKey;
          const isApplying = applyingPath === item.path;

          return (
            <ToolchainTableRow key={item.path} staggerIndex={index}>
              <ToolchainTableCell align="left" className="font-mono text-xs whitespace-nowrap">
                {item.version?.trim() || "—"}
              </ToolchainTableCell>
              <ToolchainTableCell align="left" className="min-w-0 max-w-0 overflow-hidden">
                <MonospacePath value={item.path} mode="truncate" />
              </ToolchainTableCell>
              <ToolchainTableCell align="left">
                <div className="flex flex-wrap gap-1">
                  {item.is_preferred ? (
                    <Badge variant="success" className="text-[10px]">
                      首选
                    </Badge>
                  ) : null}
                  {isPathDefault ? (
                    <Badge variant="outline" className="text-[10px]">
                      PATH 默认
                    </Badge>
                  ) : null}
                  {item.is_store_alias ? (
                    <Badge variant="warning" className="text-[10px]">
                      Store
                    </Badge>
                  ) : null}
                  {item.is_preferred && !pathApplied ? (
                    <Badge variant="warning" className="text-[10px]">
                      未同步
                    </Badge>
                  ) : null}
                </div>
              </ToolchainTableCell>
              <ToolchainTableCell align="right" className="whitespace-nowrap">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 px-2.5 text-xs"
                  disabled={item.is_store_alias || item.is_preferred || isApplying}
                  onClick={() => onApplyPreferred(item.path)}
                >
                  {isApplying ? <Spinner size="xs" /> : null}
                  设为首选
                </Button>
              </ToolchainTableCell>
            </ToolchainTableRow>
          );
        })}
      </TableBody>
    </ToolchainTable>
  );
}

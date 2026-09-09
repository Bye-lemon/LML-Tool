import { RawOutputDialog } from "@/components/development/RawOutputDialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { DEVELOPMENT_ECOSYSTEMS, TOOL_STATUS } from "@/lib/development-workbench";
import type { WorkbenchTool } from "@/lib/generated/ipc-types";

export function WorkbenchFilter({
  ecosystem,
  onEcosystemChange,
  search,
  onSearchChange,
}: {
  ecosystem: string;
  onEcosystemChange: (value: string) => void;
  search?: string;
  onSearchChange?: (value: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Select value={ecosystem} onValueChange={onEcosystemChange}>
        <SelectTrigger aria-label="生态筛选" className="w-40">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {DEVELOPMENT_ECOSYSTEMS.map((item) => (
            <SelectItem key={item.id} value={item.id}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {onSearchChange && (
        <Input
          className="w-full sm:w-64"
          aria-label="搜索工具、版本或路径"
          placeholder="搜索工具、版本或路径"
          value={search ?? ""}
          onChange={(event) => onSearchChange(event.target.value)}
        />
      )}
    </div>
  );
}

export function ToolStatus({ status }: { status: string }) {
  return (
    <Badge
      variant={
        status === "ready"
          ? "success"
          : status === "error"
            ? "destructive"
            : ["off_path", "unknown"].includes(status)
              ? "warning"
              : "secondary"
      }
    >
      {TOOL_STATUS[status] ?? status}
    </Badge>
  );
}

export function ToolInstances({ tool }: { tool: WorkbenchTool }) {
  return (
    <div className="space-y-3">
      {tool.instances.length === 0 && (
        <p className="text-muted-foreground text-sm">未在应用 PATH 或已知安装目录发现此工具；未扫描整块磁盘。</p>
      )}
      {tool.instances.map((instance) => (
        <div key={instance.path} className="bg-muted/20 space-y-2 rounded-md border p-3">
          <div className="flex flex-wrap items-center gap-2">
            <ToolStatus status={instance.status} />
            {instance.active && <Badge variant="outline">当前 PATH 命中</Badge>}
            <span className="font-mono text-xs">{instance.version ?? "版本待确认"}</span>
          </div>
          <p className="font-mono text-xs break-all">{instance.path}</p>
          <p className="text-muted-foreground text-xs">
            管理来源线索：{instance.manager === "external" ? "外部安装，归属待确认" : instance.manager}
            。管理动作会向所选管理器复核记录。
          </p>
          <RawOutputDialog
            title={`${tool.label} 检测证据 · ${instance.path}`}
            label="检测证据"
            output={instance.evidence}
          />
        </div>
      ))}
    </div>
  );
}

export function RelatedSourceLink({ ecosystem }: { ecosystem: string }) {
  if (!["javascript", "python", "rust", "go"].includes(ecosystem)) return null;
  return (
    <Button variant="outline" size="sm" asChild>
      <Link to={`/mirrors?ecosystem=${encodeURIComponent(ecosystem)}`}>检查此生态的软件源</Link>
    </Button>
  );
}

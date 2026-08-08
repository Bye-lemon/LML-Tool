import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { ToolVersionDto } from "@/types/toolchain";
import { PathField } from "./display";

export function ToolchainToolCard({ title, tool }: { title?: string; tool?: ToolVersionDto | null }) {
  const label = title ?? tool?.name ?? "?";

  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 border-b py-3">
        <CardTitle className="truncate text-base font-medium">{label}</CardTitle>
        <Badge variant={tool?.available ? "success" : "outline"} className="shrink-0">
          {tool?.available ? "已安装" : "未检测到"}
        </Badge>
      </CardHeader>
      <CardContent className="min-w-0 space-y-3 pt-4 text-sm">
        <div className="space-y-1">
          <span className="text-muted-foreground text-xs">版本</span>
          <code className="font-mono text-xs">{tool?.version?.trim() || "—"}</code>
        </div>
        {tool?.path ? <PathField label="路径" value={tool.path} truncate /> : null}
      </CardContent>
    </Card>
  );
}

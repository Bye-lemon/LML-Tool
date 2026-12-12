import {
  FileDiff,
  GitPullRequestArrow,
  ListChecks,
  ShieldCheck,
  Terminal,
  TriangleAlert,
} from "@/components/ui/fluent-icons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableScrollRegion,
} from "@/components/ui/table";
import type { PluginPlan } from "@/types/dsh-plugins";

interface PlanPreviewProps {
  plan: PluginPlan | null;
  busy: boolean;
}

const STRATEGY_LABEL: Record<string, string> = {
  pnpm: "pnpm 依赖更新",
  git: "git 跟踪",
  none: "无需安装",
};

function mb(value: number): string {
  if (value <= 0) return "未知";
  return (value / (1024 * 1024)).toFixed(0) + " MB";
}

export function PlanPreview({ plan, busy }: PlanPreviewProps) {
  if (busy || !plan) {
    return (
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <ListChecks className="size-4" aria-hidden="true" />
            预演计划
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-muted-foreground text-xs">{busy ? "正在生成预演…" : "预演只读，不写任何文件。"}</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="flex items-center gap-2 text-sm">
          <ListChecks className="size-4" aria-hidden="true" />
          预演计划
        </CardTitle>
        <Badge variant={plan.changes.length > 0 ? "warning" : "outline"}>
          {plan.changes.length} 项 · {STRATEGY_LABEL[plan.strategy] ?? plan.strategy}
        </Badge>
      </CardHeader>
      <CardContent className="space-y-3">
        {plan.warnings.length > 0 ? (
          <Alert variant="warning">
            <TriangleAlert aria-hidden="true" />
            <AlertTitle>需要注意</AlertTitle>
            <AlertDescription>
              <ul className="list-disc space-y-1 pl-4">
                {plan.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        ) : null}

        <div className="flex flex-wrap gap-2 text-xs">
          <Badge variant="outline" className="gap-1 font-normal">
            <ShieldCheck className="size-3" aria-hidden="true" />
            {plan.requireFrozen ? "冻结锁文件安装" : "普通安装"}
          </Badge>
          <Badge variant={plan.system.nodeOk ? "outline" : "destructive"} className="gap-1 font-normal">
            Node {plan.system.nodeVersion || "未知"}
          </Badge>
          <Badge variant={plan.system.writable ? "outline" : "destructive"} className="gap-1 font-normal">
            {plan.system.writable ? "目录可写" : "目录不可写"}
          </Badge>
          <Badge variant="outline" className="gap-1 font-normal">
            磁盘余量 {mb(plan.system.diskFreeBytes)} / 预计 {mb(plan.system.diskNeededBytes)}
          </Badge>
        </div>

        {plan.changes.length > 0 ? (
          <TableScrollRegion label="预演变更列表" className="max-h-64 min-h-16">
            <Table className="w-full text-left text-xs">
              <TableHeader className="text-muted-foreground sticky top-0 bg-[var(--surface-toolbar)]">
                <TableRow>
                  <TableHead scope="col" className="py-1.5 pr-2 font-medium">
                    插件
                  </TableHead>
                  <TableHead scope="col" className="py-1.5 pr-2 font-medium">
                    当前
                  </TableHead>
                  <TableHead scope="col" className="py-1.5 pr-2 font-medium">
                    目标
                  </TableHead>
                  <TableHead scope="col" className="py-1.5 pr-2 font-medium">
                    方式
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {plan.changes.map((change) => (
                  <TableRow key={change.name} className="border-border/60 border-b last:border-b-0">
                    <TableCell className="py-1.5 pr-2 font-mono break-all">{change.name}</TableCell>
                    <TableCell className="text-muted-foreground py-1.5 pr-2 font-mono tabular-nums">
                      {change.current || "—"}
                    </TableCell>
                    <TableCell className="py-1.5 pr-2 font-mono font-semibold tabular-nums">{change.target}</TableCell>
                    <TableCell className="text-muted-foreground py-1.5 pr-2">
                      {change.scope === "git" ? (
                        <GitPullRequestArrow className="size-3.5" aria-label="git pull" />
                      ) : (
                        "manifest"
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableScrollRegion>
        ) : (
          <p className="text-muted-foreground text-xs">没有可安装的更新。</p>
        )}

        {plan.processes.length > 0 ? (
          <div className="space-y-1 text-xs">
            <p className="flex items-center gap-1.5 font-medium">
              <Terminal className="size-3.5" aria-hidden="true" />
              安装前需要停止的进程
            </p>
            {plan.processes.map((process) => (
              <p key={process.name} className="text-muted-foreground font-mono">
                {process.name} · pid {process.pid || "未运行"} · 端口 {process.port || "—"}
                {process.selfRestart ? " · 安装后自动拉起" : ""}
              </p>
            ))}
          </div>
        ) : null}

        {plan.skipped.length > 0 ? (
          <details className="text-xs">
            <summary className="text-muted-foreground cursor-pointer select-none">
              跳过的项目（{plan.skipped.length}）
            </summary>
            <ul className="text-muted-foreground mt-1 list-disc space-y-0.5 pl-4">
              {plan.skipped.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </details>
        ) : null}

        {plan.notes.length > 0 ? (
          <ul className="text-muted-foreground list-disc space-y-0.5 pl-4 text-xs">
            {plan.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        ) : null}

        {plan.command ? (
          <p className="text-muted-foreground flex items-start gap-1.5 font-mono text-[11px]">
            <FileDiff className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            {plan.command}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

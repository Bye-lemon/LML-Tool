import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ApplyMirrorReportDto } from "@/types/mirrors";

export interface MirrorApplyErrorItem {
  label: string;
  message: string;
}

export function deriveApplyResultTitle(reports: ApplyMirrorReportDto[], errors: MirrorApplyErrorItem[] = []): string {
  if (reports.length === 0 && errors.length > 0) return "应用失败";

  const steps = reports.flatMap((r) => r.steps);
  const stepFailed = steps.some((s) => !s.success);
  const hasErrors = errors.length > 0;
  const hasSuccess = steps.some((s) => s.success) || reports.some((r) => r.steps.length === 0 && !hasErrors);

  if ((stepFailed || hasErrors) && hasSuccess) return "部分成功";
  if (stepFailed || hasErrors) return "应用失败";
  return "应用成功";
}

function StepSuccessBadge({ success }: { success: boolean }) {
  return (
    <Badge variant={success ? "success" : "destructive"} className="text-[10px]">
      {success ? "成功" : "失败"}
    </Badge>
  );
}

export function MirrorApplyResultDialog({
  open,
  onOpenChange,
  reports,
  errors = [],
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  reports: ApplyMirrorReportDto[];
  errors?: MirrorApplyErrorItem[];
}) {
  const title = deriveApplyResultTitle(reports, errors);
  const summary = reports
    .map((r) => r.message)
    .filter(Boolean)
    .join("\n");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] max-w-2xl flex-col overflow-hidden">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="whitespace-pre-wrap">{summary || "各步骤详情如下。"}</DialogDescription>
        </DialogHeader>

        <div className="flex-1 space-y-4 overflow-y-auto py-1">
          {errors.length > 0 ? (
            <div className="space-y-2">
              <p className="text-sm font-medium">未能完成的生态</p>
              <ul className="space-y-2">
                {errors.map((item) => (
                  <li key={item.label} className="bg-destructive/10 rounded-md border px-3 py-2 text-sm">
                    <span className="font-medium">{item.label}</span>
                    <p className="text-muted-foreground mt-1 font-mono text-xs break-all">{item.message}</p>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {reports.map((report) => (
            <div key={`${report.ecosystem}-${report.preset_id}-${report.scope}`} className="space-y-2">
              <p className="text-sm font-medium">
                {report.ecosystem}
                <span className="text-muted-foreground font-normal">
                  {" "}
                  · {report.preset_id} · {report.scope}
                </span>
              </p>
              {report.steps.length > 0 ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>层</TableHead>
                      <TableHead>动作</TableHead>
                      <TableHead>结果</TableHead>
                      <TableHead>详情</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.steps.map((step, idx) => (
                      <TableRow key={`${report.ecosystem}-${step.layer}-${step.action}-${idx}`}>
                        <TableCell className="font-mono text-xs">{step.layer}</TableCell>
                        <TableCell className="text-xs">{step.action}</TableCell>
                        <TableCell>
                          <StepSuccessBadge success={step.success} />
                        </TableCell>
                        <TableCell className="max-w-xs font-mono text-[11px] break-all">{step.detail || "—"}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <p className="text-muted-foreground text-sm">无步骤记录</p>
              )}
            </div>
          ))}
        </div>

        <DialogFooter>
          <Button type="button" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

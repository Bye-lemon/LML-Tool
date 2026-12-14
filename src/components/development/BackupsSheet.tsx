import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Spinner } from "@/components/ui/spinner";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt } from "@/components/layout/state-art";
import { STATE_COPY } from "@/lib/state-copy";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { developmentKeys } from "@/hooks/useDevelopmentWorkbench";
import * as api from "@/lib/development-workbench-api";
import type { WorkbenchConfigPlan } from "@/lib/generated/ipc-types";

export function BackupsSheet({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const backups = useQuery({ queryKey: developmentKeys.backups, queryFn: api.listDevelopmentBackups, retry: false });
  const [plan, setPlan] = useState<WorkbenchConfigPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  async function preview(id: string) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      setPlan(await api.previewDevelopmentRestore(id));
    } catch (error) {
      setError(String(error));
    } finally {
      setBusy(false);
    }
  }
  async function apply() {
    if (!plan) return;
    setBusy(true);
    setError("");
    try {
      setMessage(await api.applyDevelopmentSource(plan.token));
      setPlan(null);
      await Promise.all([
        client.invalidateQueries({ queryKey: ["development-workbench", "sources"] }),
        client.invalidateQueries({ queryKey: ["development-workbench", "scan"] }),
        client.invalidateQueries({ queryKey: developmentKeys.backups }),
        client.invalidateQueries({ queryKey: ["env"] }),
        client.invalidateQueries({ queryKey: ["toolchain"] }),
      ]);
    } catch (error) {
      setError(String(error));
      setPlan(null);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-6 sm:max-w-[38rem]">
        <SheetHeader>
          <SheetTitle>配置备份与恢复</SheetTitle>
          <SheetDescription className="text-xs">显示最近 50 条工作台备份；恢复前生成变更预览。</SheetDescription>
        </SheetHeader>
        <div className="mt-4 min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
          {backups.error && (
            <QueryErrorState title="备份读取失败" error={backups.error} onRetry={() => void backups.refetch()} />
          )}
          {backups.data?.length === 0 && (
            <EmptyState
              className="py-6"
              illustration={<DrawerArt className="w-[120px]" />}
              title={STATE_COPY.empty.title}
              description="恢复或应用一次配置后，备份会出现在这里。"
              quote={STATE_COPY.empty.quote}
              quoteBy={STATE_COPY.empty.quoteBy}
            />
          )}
          {backups.data?.map((backup) => (
            <div key={backup.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm">
                  {backup.source} · {new Date(backup.createdAtMs).toLocaleString()}
                </p>
                <p className="text-muted-foreground mt-1 font-mono text-xs break-all">{backup.target}</p>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={busy || backup.restored}
                onClick={() => void preview(backup.id)}
              >
                {backup.restored ? "已恢复" : "预览恢复"}
              </Button>
            </div>
          ))}
          {plan && (
            <section className="space-y-2 rounded-md border p-3" aria-labelledby="development-restore-plan">
              <h2 id="development-restore-plan" className="text-sm font-semibold">
                恢复预览 · {plan.source}
              </h2>
              <p className="text-muted-foreground font-mono text-xs break-all">{plan.target}</p>
              <div className="grid gap-2 sm:grid-cols-2">
                <div>
                  <p className="text-muted-foreground mb-1 text-xs">当前</p>
                  <pre className="bg-muted/30 rounded p-2 font-mono text-xs break-all whitespace-pre-wrap">
                    {plan.before}
                  </pre>
                </div>
                <div>
                  <p className="text-muted-foreground mb-1 text-xs">恢复为</p>
                  <pre className="bg-muted/30 rounded p-2 font-mono text-xs break-all whitespace-pre-wrap">
                    {plan.after}
                  </pre>
                </div>
              </div>
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {plan.impact.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <div className="flex gap-2">
                <Button variant="outline" disabled={busy} onClick={() => setPlan(null)}>
                  取消
                </Button>
                <Button disabled={busy} onClick={() => void apply()}>
                  {busy && <Spinner size="sm" />}确认恢复
                </Button>
              </div>
            </section>
          )}
          {message && (
            <Alert>
              <AlertDescription>{message}</AlertDescription>
            </Alert>
          )}
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

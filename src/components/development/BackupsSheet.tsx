import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Spinner } from "@/components/ui/spinner";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt } from "@/components/layout/state-art";
import { WorkbenchListRow } from "@/components/development/WorkbenchListRow";
import { STATE_COPY } from "@/lib/state-copy";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { developmentKeys } from "@/hooks/useDevelopmentWorkbench";
import * as api from "@/lib/development-workbench-api";
import type { WorkbenchConfigBackup, WorkbenchSourceLayersPlan } from "@/lib/generated/specta-bindings";

const LAYER_LABEL: Record<string, string> = {
  file: "用户配置文件",
  env: "用户环境变量",
  restore: "备份恢复",
};

interface BackupGroup {
  key: string;
  source: string;
  createdAtMs: number;
  backups: WorkbenchConfigBackup[];
}

/** 同一次写入写下的多个目标共用一个批次；旧记录没有批次号，各自成组。 */
function groupBackups(backups: WorkbenchConfigBackup[]) {
  const groups: BackupGroup[] = [];
  const byBatch = new Map<string, BackupGroup>();
  for (const backup of backups) {
    const known = backup.batch ? byBatch.get(backup.batch) : undefined;
    if (known) {
      known.backups.push(backup);
      known.createdAtMs = Math.max(known.createdAtMs, backup.createdAtMs);
      continue;
    }
    const group: BackupGroup = {
      key: backup.batch ? `batch:${backup.batch}` : `backup:${backup.id}`,
      source: backup.source,
      createdAtMs: backup.createdAtMs,
      backups: [backup],
    };
    if (backup.batch) byBatch.set(backup.batch, group);
    groups.push(group);
  }
  for (const group of groups) {
    group.backups.sort((left, right) => left.createdAtMs - right.createdAtMs || left.id.localeCompare(right.id));
  }
  return groups.sort((left, right) => right.createdAtMs - left.createdAtMs);
}

export function BackupsSheet({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const backups = useQuery({ queryKey: developmentKeys.backups, queryFn: api.listDevelopmentBackups, retry: false });
  const [plan, setPlan] = useState<WorkbenchSourceLayersPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const groups = groupBackups(backups.data ?? []);
  async function preview(id: string) {
    setBusy(true);
    setError("");
    setMessage("");
    setPlan(null);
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
      setMessage(await api.applyDevelopmentSourceLayers(plan.token));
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
          <SheetDescription className="text-xs">
            显示最近 50 条工作台备份；同一次写入的目标整批恢复，恢复前生成变更预览。
          </SheetDescription>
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
          {groups.map((group) => {
            const restorable = group.backups.find((backup) => !backup.restored);
            return (
              <div key={group.key} className="rounded-md border">
                <div className="flex flex-wrap items-center gap-2 px-3 py-2">
                  <p className="text-sm">
                    {group.source} · {new Date(group.createdAtMs).toLocaleString()}
                  </p>
                  <span className="text-muted-foreground text-xs">{group.backups.length} 个目标</span>
                  <Button
                    className="ms-auto"
                    variant="outline"
                    size="sm"
                    disabled={busy || !restorable}
                    onClick={() => {
                      if (restorable) void preview(restorable.id);
                    }}
                  >
                    {restorable ? "预览恢复" : "已恢复"}
                  </Button>
                </div>
                {group.backups.map((backup) => (
                  <WorkbenchListRow
                    key={backup.id}
                    inline
                    title={<span className="font-mono text-xs break-all">{backup.target}</span>}
                    meta={backup.restored ? <Badge variant="secondary">已恢复</Badge> : undefined}
                  />
                ))}
              </div>
            );
          })}
          {plan && (
            <section className="space-y-3 rounded-md border p-3" aria-labelledby="development-restore-plan">
              <h2 id="development-restore-plan" className="text-sm font-semibold">
                恢复预览 · {plan.source}
              </h2>
              {plan.layers.map((layer) => (
                <div key={`${layer.scope}-${layer.target}`} className="space-y-1.5">
                  <p className="text-xs font-medium">{LAYER_LABEL[layer.scope] ?? layer.scope}</p>
                  <p className="text-muted-foreground font-mono text-xs break-all">{layer.target}</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div>
                      <p className="text-muted-foreground mb-1 text-xs">修改前</p>
                      <pre className="bg-muted/30 rounded p-2 font-mono text-xs break-all whitespace-pre-wrap">
                        {layer.before}
                      </pre>
                    </div>
                    <div>
                      <p className="text-muted-foreground mb-1 text-xs">修改后</p>
                      <pre className="bg-muted/30 rounded p-2 font-mono text-xs break-all whitespace-pre-wrap">
                        {layer.after}
                      </pre>
                    </div>
                  </div>
                </div>
              ))}
              {plan.impact.length > 0 && (
                <ul className="list-disc space-y-1 pl-5 text-sm">
                  {plan.impact.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              )}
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

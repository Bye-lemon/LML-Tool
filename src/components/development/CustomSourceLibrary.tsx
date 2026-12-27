import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { StaggerList } from "@/components/layout/motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogBody,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt } from "@/components/layout/state-art";
import { STATE_COPY } from "@/lib/state-copy";
import { developmentKeys } from "@/hooks/useDevelopmentWorkbench";
import * as api from "@/lib/development-workbench-api";
import type { WorkbenchCustomSource } from "@/lib/generated/specta-bindings";

export function CustomSourceLibrary({
  source,
  selectedId,
  value,
  testUrl,
  disabled,
  onSelect,
}: {
  source: string;
  selectedId: string | null;
  value: string;
  testUrl: string;
  disabled: boolean;
  onSelect: (item: WorkbenchCustomSource) => void;
}) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: developmentKeys.customSources,
    queryFn: api.listDevelopmentCustomSources,
    retry: false,
  });
  const [editing, setEditing] = useState<WorkbenchCustomSource | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<WorkbenchCustomSource | null>(null);
  const [form, setForm] = useState({ name: "", value: "", testUrl: "", note: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function edit(item: WorkbenchCustomSource | null) {
    setError("");
    setForm(
      item
        ? { name: item.name, value: item.value, testUrl: item.testUrl ?? "", note: item.note }
        : { name: "", value, testUrl, note: "" },
    );
    setEditing(item);
  }
  async function save() {
    setBusy(true);
    setError("");
    try {
      const item = await api.saveDevelopmentCustomSource({
        ...form,
        source,
        id: editing?.id ?? null,
        expectedRevision: editing?.revision ?? null,
        testUrl: form.testUrl.trim() || null,
      });
      client.setQueryData<WorkbenchCustomSource[]>(developmentKeys.customSources, (old = []) => [
        ...old.filter((row) => row.id !== item.id),
        item,
      ]);
      setEditing(undefined);
      onSelect(item);
      void client.invalidateQueries({ queryKey: developmentKeys.customSources });
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!deleting) return;
    setBusy(true);
    setError("");
    try {
      await api.deleteDevelopmentCustomSource(deleting.id, deleting.revision);
      client.setQueryData<WorkbenchCustomSource[]>(developmentKeys.customSources, (old = []) =>
        old.filter((row) => row.id !== deleting.id),
      );
      setDeleting(null);
      void client.invalidateQueries({ queryKey: developmentKeys.customSources });
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  const items = query.data?.filter((item) => item.source === source) ?? [];
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-end gap-2">
        <Button size="sm" variant="ghost" disabled={busy || query.isFetching} onClick={() => void query.refetch()}>
          刷新镜像
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={disabled || query.isPending || !!query.error}
          onClick={() => edit(null)}
        >
          新增镜像
        </Button>
      </div>
      {query.isPending && (
        <p role="status" className="text-sm">
          正在读取镜像库…
        </p>
      )}
      {query.error && (
        <QueryErrorState title="镜像库读取失败" error={query.error} onRetry={() => void query.refetch()} />
      )}
      {!query.isPending && !query.error && !items.length && (
        <EmptyState
          className="py-6"
          illustration={<DrawerArt className="w-[160px]" />}
          title={STATE_COPY.empty.title}
          description="保存过的镜像会列在这里，点「新增镜像」开始。"
          quote={STATE_COPY.empty.quote}
          quoteBy={STATE_COPY.empty.quoteBy}
        />
      )}
      <StaggerList className="responsive-cards max-h-[clamp(12rem,40dvh,36rem)] gap-2 overflow-y-auto">
        {items.map((item) => (
          <div key={item.id} className="flex items-center gap-2 rounded-md border p-2">
            <Button
              variant="ghost"
              size="bare"
              type="button"
              disabled={disabled}
              aria-label={`选择镜像 ${item.name}`}
              aria-pressed={selectedId === `user:${item.id}`}
              onClick={() => onSelect(item)}
              className="interactive-card aria-pressed:bg-primary/10 min-w-0 flex-1 rounded p-1 text-left"
            >
              <span className="block text-sm font-medium">{item.name}</span>
              <span className="text-muted-foreground block truncate font-mono text-xs">{item.value}</span>
              {item.note && <span className="text-muted-foreground block truncate text-xs">{item.note}</span>}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={disabled}
              onClick={() => edit(item)}
              aria-label={`编辑 ${item.name}`}
            >
              编辑
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={disabled}
              onClick={() => {
                setError("");
                setDeleting(item);
              }}
              aria-label={`删除 ${item.name}`}
            >
              删除
            </Button>
          </div>
        ))}
      </StaggerList>
      <Dialog
        open={editing !== undefined}
        busy={busy}
        onOpenChange={(open) => {
          if (!open) setEditing(undefined);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? "编辑镜像" : "新增镜像"}</DialogTitle>
            <DialogDescription>
              仅保存镜像预设；应用到工具配置仍需预览并确认。地址不能包含凭据或查询参数。
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            {(
              [
                ["name", "镜像名称"],
                ["value", "镜像地址"],
                ["testUrl", "测试地址（可选）"],
                ["note", "备注（可选）"],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className="space-y-1.5">
                <Label htmlFor={`custom-source-${key}`}>{label}</Label>
                <Input
                  id={`custom-source-${key}`}
                  value={form[key]}
                  maxLength={key === "name" ? 60 : key === "note" ? 300 : 8192}
                  disabled={busy}
                  onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                />
              </div>
            ))}
            {error && (
              <p role="alert" className="text-destructive text-sm">
                {error}
              </p>
            )}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setEditing(undefined)}>
              取消
            </Button>
            <Button disabled={busy || !form.name.trim() || !form.value.trim()} onClick={() => void save()}>
              保存镜像
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!deleting}
        busy={busy}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>删除镜像预设</DialogTitle>
            <DialogDescription>只删除以下本机镜像记录，不修改工具当前配置或配置备份。</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <p>{deleting?.name}</p>
            <p className="font-mono text-xs break-all">{deleting?.value}</p>
            {error && (
              <p role="alert" className="text-destructive text-sm">
                {error}
              </p>
            )}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setDeleting(null)}>
              取消
            </Button>
            <Button variant="destructive" disabled={busy} onClick={() => void remove()}>
              确认删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

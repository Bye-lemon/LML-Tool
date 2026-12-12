import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ChevronDown, Terminal } from "@/components/ui/fluent-icons";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { notifyOperationError } from "@/lib/feedback";
import { openSshSession } from "@/lib/ssh-session-api";
import {
  buildCommand,
  directionMeta,
  formatDuration,
  hasErrors,
  STATUS_META,
  type TunnelFieldErrors,
} from "@/lib/port-forward";
import type { PortForwardDraft, PortForwardTunnel, TunnelLogKind } from "@/types/port-forward";
import { MappingCard } from "./MappingCard";

const LOG_KIND_CLASS: Record<TunnelLogKind, string> = {
  info: "text-foreground",
  ok: "text-success",
  warn: "text-warning",
  error: "text-destructive",
};

function clockOf(at: number): string {
  return new Date(at).toLocaleTimeString("zh-CN", { hour12: false });
}

interface TunnelDetailProps {
  tunnel: PortForwardTunnel | null;
  draft: PortForwardDraft;
  errors: TunnelFieldErrors;
  dirty: boolean;
  hosts: string[];
  saving: boolean;
  starting: boolean;
  onDraft: (patch: Partial<PortForwardDraft>) => void;
  onSave: () => void;
  onStart: () => void;
  onStop: () => void;
  onDelete: () => void;
  onKeep: () => void;
  onCopy: () => void;
}

export function TunnelDetail({
  tunnel,
  draft,
  errors,
  dirty,
  hosts,
  saving,
  starting,
  onDraft,
  onSave,
  onStart,
  onStop,
  onDelete,
  onKeep,
  onCopy,
}: TunnelDetailProps) {
  const meta = directionMeta(draft.direction);
  const status = tunnel ? STATUS_META[tunnel.status] : null;
  const busy = tunnel
    ? tunnel.status === "running" || tunnel.status === "connecting" || tunnel.status === "reconnecting"
    : false;
  const invalid = hasErrors(errors);
  const command = buildCommand(draft);
  const addressHint =
    draft.listenAddress === "0.0.0.0"
      ? draft.direction === "L"
        ? "绑定 0.0.0.0：同网段的其他人也能连到这台电脑的该端口。"
        : "绑定 0.0.0.0：需要服务器 sshd 开启 GatewayPorts clientspecified，否则只会绑到回环。"
      : draft.direction === "L"
        ? "仅本机可访问，最安全。"
        : "仅服务器自身可访问，最安全。";

  return (
    <div className="min-w-0">
      <div className="border-border flex flex-wrap items-center gap-2 border-b px-3 py-2.5">
        <span className="border-border text-muted-foreground rounded border px-1.5 py-0.5 font-mono text-[11px] leading-4">
          {meta.flag}
        </span>
        <h2 className="max-w-[18rem] truncate text-sm font-semibold">{draft.name.trim() || "未命名隧道"}</h2>
        {status ? <Badge variant={status.variant}>{status.label}</Badge> : <Badge variant="outline">草稿</Badge>}
        {draft.ephemeral && <Badge variant="secondary">临时</Badge>}
        {tunnel?.status === "running" && tunnel.startedAt && (
          <span className="text-muted-foreground text-xs">{formatDuration(tunnel.startedAt)}</span>
        )}
        {busy && <Spinner size="xs" decorative />}
        <span className="flex-1" />
        {draft.ephemeral && draft.id && (
          <Button variant="outline" size="sm" onClick={onKeep}>
            保留为常规隧道
          </Button>
        )}
        {draft.id && (
          <Button variant="ghost" size="sm" onClick={onDelete}>
            删除
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          disabled={!draft.hostAlias.trim()}
          onClick={() => {
            void openSshSession(draft.hostAlias).catch((error) => notifyOperationError("打开终端失败", error));
          }}
        >
          <Terminal />
          打开终端
        </Button>
        <Button variant="outline" size="sm" onClick={onSave} disabled={!dirty || saving || invalid}>
          {saving ? "保存中…" : "保存"}
        </Button>
        {busy ? (
          <Button variant="outline" size="sm" onClick={onStop}>
            停止
          </Button>
        ) : (
          <Button size="sm" onClick={onStart} disabled={starting || invalid}>
            {starting ? "启动中…" : "启动"}
          </Button>
        )}
      </div>

      {tunnel?.message && (
        <p
          className={cn(
            "border-b px-3 py-1.5 text-xs",
            tunnel.status === "error"
              ? "border-destructive/30 bg-destructive-surface text-destructive"
              : "border-border text-muted-foreground bg-muted/40",
          )}
        >
          {tunnel.message}
        </p>
      )}

      <div className="space-y-3 p-3">
        <MappingCard
          direction={draft.direction}
          hostAlias={draft.hostAlias}
          listenAddress={draft.listenAddress}
          listenPort={draft.listenPort}
          targetHost={draft.targetHost}
          targetPort={draft.targetPort}
        />

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground text-xs">方向</span>
          <div
            className="border-border bg-muted/50 inline-flex items-center gap-0.5 rounded-md border p-0.5"
            role="group"
            aria-label="转发方向"
          >
            {(["L", "R"] as const).map((direction) => {
              const directionMetaValue = directionMeta(direction);
              const active = draft.direction === direction;
              return (
                <button
                  key={direction}
                  type="button"
                  aria-pressed={active}
                  disabled={busy}
                  onClick={() => onDraft({ direction })}
                  className={cn(
                    "focus-windows rounded px-2 py-1 text-xs font-medium transition-colors focus-visible:outline-none",
                    active
                      ? "bg-card text-foreground shadow-[var(--shadow-raised)]"
                      : "text-muted-foreground hover:text-foreground",
                    busy && "cursor-not-allowed opacity-50",
                  )}
                >
                  {directionMetaValue.flag} {directionMetaValue.label}
                </button>
              );
            })}
          </div>
          <span className="text-muted-foreground text-xs">{busy ? "停止后可切换方向" : "换方向会移动到对应分组"}</span>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="名称" error={errors.name}>
            <Input
              value={draft.name}
              onChange={(event) => onDraft({ name: event.target.value })}
              placeholder="例如 内网数据库"
            />
          </Field>
          <div className="space-y-2">
            <Label htmlFor="pf-host">SSH 主机</Label>
            <div className="flex gap-1.5">
              <Input
                id="pf-host"
                value={draft.hostAlias}
                onChange={(event) => onDraft({ hostAlias: event.target.value })}
                placeholder="prod-web"
                autoComplete="off"
                aria-invalid={Boolean(errors.hostAlias)}
                aria-describedby={errors.hostAlias ? "pf-host-error" : "pf-host-help"}
              />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="h-9 w-9 shrink-0"
                    aria-label="从 SSH 配置中选择主机"
                    disabled={hosts.length === 0}
                  >
                    <ChevronDown />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="max-h-64 overflow-y-auto">
                  {hosts.map((host) => (
                    <DropdownMenuItem key={host} onClick={() => onDraft({ hostAlias: host })}>
                      <span className="font-mono text-xs">{host}</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <p id="pf-host-help" className="text-muted-foreground text-xs">
              来自 ~/.ssh/config 的 Host 别名，也可直接输入
            </p>
            {errors.hostAlias && (
              <p id="pf-host-error" role="alert" className="text-destructive text-sm">
                {errors.hostAlias}
              </p>
            )}
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <fieldset className="border-border min-w-0 rounded-md border p-3">
            <legend className="text-muted-foreground px-1 text-xs">监听端 · {meta.listenerSide}</legend>
            <div className="space-y-3">
              <Field label="地址" description={addressHint}>
                <NativeSelect
                  className="w-full"
                  value={draft.listenAddress}
                  onChange={(event) => onDraft({ listenAddress: event.target.value })}
                >
                  <NativeSelectOption value="127.0.0.1">127.0.0.1（仅回环）</NativeSelectOption>
                  <NativeSelectOption value="0.0.0.0">0.0.0.0（所有网卡）</NativeSelectOption>
                </NativeSelect>
              </Field>
              <Field label="端口" error={errors.listenPort}>
                <Input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={65535}
                  value={Number.isFinite(draft.listenPort) ? draft.listenPort : ""}
                  onChange={(event) => onDraft({ listenPort: Number(event.target.value) })}
                />
              </Field>
            </div>
          </fieldset>

          <fieldset className="border-border min-w-0 rounded-md border p-3">
            <legend className="text-muted-foreground px-1 text-xs">目标端 · {meta.targetSide}</legend>
            <div className="space-y-3">
              <Field
                label="主机"
                description={
                  draft.direction === "L"
                    ? "从服务器视角解析，通常是 localhost。"
                    : "从本机视角解析，通常是 localhost。"
                }
                error={errors.targetHost}
              >
                <Input
                  value={draft.targetHost}
                  onChange={(event) => onDraft({ targetHost: event.target.value })}
                  placeholder="localhost"
                  autoComplete="off"
                />
              </Field>
              <Field label="端口" error={errors.targetPort}>
                <Input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={65535}
                  value={Number.isFinite(draft.targetPort) ? draft.targetPort : ""}
                  onChange={(event) => onDraft({ targetPort: Number(event.target.value) })}
                />
              </Field>
            </div>
          </fieldset>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <label className="flex items-center gap-2">
            <Checkbox
              checked={draft.autoReconnect}
              onCheckedChange={(checked) => onDraft({ autoReconnect: checked === true })}
            />
            断线自动重连
          </label>
          <label className={cn("flex items-center gap-2", draft.ephemeral && "text-muted-foreground")}>
            <Checkbox
              checked={draft.autoStart && !draft.ephemeral}
              disabled={draft.ephemeral}
              onCheckedChange={(checked) => onDraft({ autoStart: checked === true })}
            />
            随应用启动
          </label>
          {draft.ephemeral && <span className="text-muted-foreground text-xs">临时隧道不参与自启</span>}
          <span className="text-muted-foreground text-xs">保持连接：ServerAliveInterval 30s（固定）</span>
        </div>

        <div className="border-border space-y-1.5 border-t pt-3">
          <div className="flex items-start gap-2">
            <pre className="bg-muted/50 border-border min-w-0 flex-1 rounded-md border px-2.5 py-2 font-mono text-[11px] leading-5 break-all whitespace-pre-wrap">
              {tunnel && !dirty ? tunnel.command : command}
            </pre>
            <Button variant="outline" size="sm" onClick={onCopy}>
              复制
            </Button>
          </div>
          <p className="text-muted-foreground text-[11px]">
            与「启动」实际执行的参数一致；关闭应用即结束，不影响远端服务。
          </p>
        </div>

        {tunnel && tunnel.log.length > 0 && (
          <div className="border-border border-t pt-3">
            <div className="text-muted-foreground mb-1.5 flex items-center justify-between text-[11px]">
              <span>最近日志</span>
              <span className="font-mono">{draft.hostAlias} · ssh</span>
            </div>
            <ul className="bg-muted/40 border-border max-h-32 overflow-y-auto rounded-md border px-2.5 py-2 font-mono text-[11px] leading-5">
              {tunnel.log.slice(-8).map((entry, index) => (
                <li
                  key={`${entry.at}-${index}`}
                  className={cn("break-all whitespace-pre-wrap", LOG_KIND_CLASS[entry.kind])}
                >
                  <span className="text-muted-foreground mr-2">{clockOf(entry.at)}</span>
                  {entry.text}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

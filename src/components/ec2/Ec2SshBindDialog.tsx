import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt } from "@/components/layout/state-art";
import { STATE_COPY } from "@/lib/state-copy";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import { useEc2SshPreview } from "@/hooks/useEc2Ssh";
import type { Ec2SshBinding, SshIpSource } from "@/types/ec2-ssh";

interface BindRow {
  key: string;
  id: string;
  alias: string;
  ip: string;
  state: string;
}

interface BindInput {
  tenantId: string;
  machineKey: string;
  instanceId: string;
  sshHost: string;
  source: SshIpSource;
  autoSync: boolean;
}

interface CreateHostInput {
  host: string;
  hostName: string;
  user: string;
  port?: number;
  identityFile: string;
}

interface Ec2SshBindDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tenantId: string;
  row: BindRow | null;
  binding?: Ec2SshBinding;
  hosts: string[];
  busy: boolean;
  onBind: (input: BindInput) => Promise<unknown>;
  onCreateHost: (input: CreateHostInput) => Promise<unknown>;
  onUnbind: () => Promise<unknown>;
  onSynced: () => void;
}

export function Ec2SshBindDialog(props: Ec2SshBindDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        {props.open && props.row ? (
          <BindForm key={`${props.row.key}:${props.binding?.sshHost ?? "new"}`} {...props} row={props.row} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function BindForm({
  onOpenChange,
  tenantId,
  row,
  binding,
  hosts,
  busy,
  onBind,
  onCreateHost,
  onUnbind,
  onSynced,
}: Ec2SshBindDialogProps & { row: BindRow }) {
  const [mode, setMode] = useState<"existing" | "new">("existing");
  const [sshHost, setSshHost] = useState(binding?.sshHost ?? hosts[0] ?? "");
  const [source, setSource] = useState<SshIpSource>(binding?.source ?? "public");
  const [autoSync, setAutoSync] = useState(binding?.autoSync ?? true);
  const [newHost, setNewHost] = useState({
    host: row.alias.replace(/[^A-Za-z0-9._-]/g, "-"),
    hostName: row.ip,
    user: "",
    port: "",
    identityFile: "",
  });
  const preview = useEc2SshPreview(tenantId, row.key, Boolean(binding));

  async function pickIdentityFile() {
    try {
      const picked = await open({ title: "选择私钥文件", multiple: false, directory: false });
      if (typeof picked === "string" && picked) {
        setNewHost((current) => ({ ...current, identityFile: picked }));
      }
    } catch (error) {
      notifyOperationError("选择私钥失败", error);
    }
  }

  async function handleSave() {
    try {
      let host = sshHost.trim();
      if (mode === "new") {
        host = newHost.host.trim();
        if (!host) {
          notifyOperationError("保存失败", "请填写 Host 别名");
          return;
        }
        if (!newHost.hostName.trim()) {
          notifyOperationError("保存失败", "请填写 HostName");
          return;
        }
        const port = Number(newHost.port);
        await onCreateHost({
          host,
          hostName: newHost.hostName.trim(),
          user: newHost.user.trim(),
          port: Number.isFinite(port) && port > 0 ? port : undefined,
          identityFile: newHost.identityFile.trim(),
        });
      }
      if (!host) {
        notifyOperationError("保存失败", "请选择或填写 SSH 主机");
        return;
      }
      await onBind({ tenantId, machineKey: row.key, instanceId: row.id, sshHost: host, source, autoSync });
      notifyOperationSuccess("已绑定 SSH 主机", host);
      onOpenChange(false);
      onSynced();
    } catch (error) {
      notifyOperationError("保存绑定失败", error);
    }
  }

  async function handleUnbind() {
    try {
      await onUnbind();
      notifyOperationSuccess("已解除绑定");
      onOpenChange(false);
    } catch (error) {
      notifyOperationError("解除绑定失败", error);
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>SSH 绑定 · {row.alias}</DialogTitle>
        <DialogDescription>
          把实例的 IP 同步到 ~/.ssh/config 中对应 Host 的 HostName；用户、端口与私钥不会被改写。
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="space-y-4">
        <div className="flex gap-2">
          <Button
            type="button"
            variant={mode === "existing" ? "default" : "outline"}
            size="sm"
            onClick={() => setMode("existing")}
          >
            绑定已有 Host
          </Button>
          <Button
            type="button"
            variant={mode === "new" ? "default" : "outline"}
            size="sm"
            onClick={() => setMode("new")}
          >
            新建 Host
          </Button>
        </div>

        {mode === "existing" && hosts.length > 0 ? (
          <Field label="目标主机" description="来自 ~/.ssh/config 的 Host 别名">
            <NativeSelect className="w-full" value={sshHost} onChange={(event) => setSshHost(event.target.value)}>
              {hosts.map((host) => (
                <NativeSelectOption key={host} value={host}>
                  {host}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        ) : mode === "existing" ? (
          <EmptyState
            className="py-6"
            illustration={<DrawerArt className="w-[112px]" />}
            title={STATE_COPY.empty.title}
            description="这里会列出 ~/.ssh/config 里的 Host；也可以切到「新建 Host」。"
            quote={STATE_COPY.empty.quote}
            quoteBy={STATE_COPY.empty.quoteBy}
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Host 别名">
              <Input
                value={newHost.host}
                onChange={(event) => setNewHost({ ...newHost, host: event.target.value })}
                placeholder="prod-web"
              />
            </Field>
            <Field label="HostName">
              <Input
                value={newHost.hostName}
                onChange={(event) => setNewHost({ ...newHost, hostName: event.target.value })}
                placeholder="54.12.3.4"
              />
            </Field>
            <Field label="用户（可选）">
              <Input
                value={newHost.user}
                onChange={(event) => setNewHost({ ...newHost, user: event.target.value })}
                placeholder="deploy"
              />
            </Field>
            <Field label="端口（可选）">
              <Input
                type="number"
                inputMode="numeric"
                value={newHost.port}
                onChange={(event) => setNewHost({ ...newHost, port: event.target.value })}
                placeholder="22"
              />
            </Field>
            <div className="space-y-2 sm:col-span-2">
              <label className="text-sm font-medium" htmlFor="ec2-ssh-identity">
                私钥文件（可选）
              </label>
              <div className="flex gap-2">
                <Input
                  id="ec2-ssh-identity"
                  value={newHost.identityFile}
                  onChange={(event) => setNewHost({ ...newHost, identityFile: event.target.value })}
                  placeholder="C:\Users\you\.ssh\id_ed25519"
                />
                <Button type="button" variant="outline" onClick={() => void pickIdentityFile()}>
                  选择…
                </Button>
              </div>
              <p className="text-muted-foreground text-xs">写入 IdentityFile，不会读取密钥内容。</p>
            </div>
          </div>
        )}

        <div className="space-y-2">
          <span className="text-sm font-medium">同步来源</span>
          <RadioGroup
            aria-label="同步来源"
            className="flex gap-4 text-sm"
            value={source}
            onValueChange={(value) => setSource(value as SshIpSource)}
          >
            <Label htmlFor="ec2-ssh-source-public" className="flex items-center gap-2">
              <RadioGroupItem value="public" id="ec2-ssh-source-public" />
              公网 IP
            </Label>
            <Label htmlFor="ec2-ssh-source-private" className="flex items-center gap-2">
              <RadioGroupItem value="private" id="ec2-ssh-source-private" />
              私有 IP
            </Label>
          </RadioGroup>
        </div>

        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={autoSync} onCheckedChange={(checked) => setAutoSync(checked === true)} />
          实例开机拿到 IP 后自动同步
        </label>

        {binding && (
          <div className="border-border bg-muted/40 rounded-md border p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono">Host {binding.sshHost}</span>
              {preview.data && (
                <Badge variant={preview.data.inSync ? "success" : "warning"}>
                  {preview.data.inSync ? "已同步" : "待同步"}
                </Badge>
              )}
            </div>
            {preview.isFetching && <Spinner size="xs" className="mt-2" />}
            {preview.data && (
              <p className="mt-1 font-mono">
                HostName {preview.data.hostName ?? "（缺失）"}
                {preview.data.hostName !== preview.data.currentIp && (
                  <>
                    {" "}
                    → <span className="text-success">{preview.data.currentIp}</span>
                  </>
                )}
              </p>
            )}
            {preview.error && <p className="text-destructive mt-1">{String(preview.error)}</p>}
          </div>
        )}
      </DialogBody>
      <DialogFooter className="flex flex-wrap justify-between gap-2">
        <div>
          {binding && (
            <Button type="button" variant="ghost" size="sm" onClick={() => void handleUnbind()} disabled={busy}>
              解除绑定
            </Button>
          )}
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="button" size="sm" onClick={() => void handleSave()} disabled={busy}>
            {busy ? <Spinner size="xs" /> : null}
            保存并同步
          </Button>
        </div>
      </DialogFooter>
    </>
  );
}

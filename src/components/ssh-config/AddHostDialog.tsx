import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { FolderOpen } from "@/components/ui/fluent-icons";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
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
import { parsePortValue, splitPatterns, type SshHostDraft } from "@/lib/ssh-config";

interface AddHostDialogProps {
  onOpenChange: (open: boolean) => void;
  existingPatterns: string[];
  onAdd: (draft: SshHostDraft) => void;
}

export function AddHostDialog({ onOpenChange, existingPatterns, onAdd }: AddHostDialogProps) {
  const [alias, setAlias] = useState("");
  const [hostName, setHostName] = useState("");
  const [user, setUser] = useState("");
  const [port, setPort] = useState("");
  const [identityFile, setIdentityFile] = useState("");
  const [proxyJump, setProxyJump] = useState("");
  const [error, setError] = useState<string | null>(null);

  const existing = new Set(existingPatterns.map((pattern) => pattern.toLowerCase()));

  const handleSubmit = () => {
    const patterns = splitPatterns(alias);
    if (!patterns.length) {
      setError("至少填写一个别名。");
      return;
    }
    const duplicate = patterns.find((pattern) => existing.has(pattern.toLowerCase()));
    if (duplicate) {
      setError("别名 " + duplicate + " 已存在。");
      return;
    }
    if (port.trim() && parsePortValue(port) === null) {
      setError("端口必须是 1–65535 的整数。");
      return;
    }
    setError(null);
    onAdd({
      patterns,
      hostName: hostName.trim(),
      user: user.trim(),
      port: port.trim(),
      identityFile: identityFile.trim(),
      proxyJump: proxyJump.trim(),
    });
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>新建 SSH 主机</DialogTitle>
          <DialogDescription>只写填写了值的指令。保存后写入 ~/.ssh/config，原文件会先备份。</DialogDescription>
        </DialogHeader>

        <form
          id="ssh-add-host-form"
          className="flex min-h-0 flex-1 flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            handleSubmit();
          }}
        >
          <DialogBody className="grid gap-4 sm:grid-cols-2">
            {error && (
              <Alert variant="destructive" className="sm:col-span-2">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            <Field label="别名（Host）" description="必填；多个模式用空格分隔。" className="sm:col-span-2">
              <Input
                value={alias}
                onChange={(event) => setAlias(event.target.value)}
                placeholder="prod-web"
                autoComplete="off"
                spellCheck={false}
                className="font-mono"
              />
            </Field>

            <Field label="主机名（HostName）" description="留空时使用别名。">
              <Input
                value={hostName}
                onChange={(event) => setHostName(event.target.value)}
                placeholder="10.0.0.10"
                autoComplete="off"
                spellCheck={false}
                className="font-mono"
              />
            </Field>

            <Field label="用户（User）">
              <Input
                value={user}
                onChange={(event) => setUser(event.target.value)}
                placeholder="root"
                autoComplete="off"
                spellCheck={false}
                className="font-mono"
              />
            </Field>

            <Field label="端口（Port）" description="留空时使用 22。">
              <Input
                value={port}
                onChange={(event) => setPort(event.target.value)}
                placeholder="22"
                inputMode="numeric"
                autoComplete="off"
                className="font-mono"
              />
            </Field>

            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="add-host-identity">
                私钥（IdentityFile）
              </label>
              <div className="flex gap-2">
                <Input
                  id="add-host-identity"
                  value={identityFile}
                  onChange={(event) => setIdentityFile(event.target.value)}
                  placeholder="~/.ssh/id_ed25519"
                  autoComplete="off"
                  spellCheck={false}
                  className="font-mono"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-9 w-9 shrink-0"
                  aria-label="选择私钥文件"
                  onClick={async () => {
                    try {
                      const picked = await open({ title: "选择私钥文件", multiple: false, directory: false });
                      if (typeof picked === "string" && picked) setIdentityFile(picked);
                    } catch {
                      // 用户取消或选择器不可用时不打断填写。
                    }
                  }}
                >
                  <FolderOpen />
                </Button>
              </div>
              <p className="text-muted-foreground text-xs">可写 ~/.ssh/ 下的文件名或绝对路径。</p>
            </div>

            <Field label="跳板（ProxyJump）" className="sm:col-span-2">
              <Input
                value={proxyJump}
                onChange={(event) => setProxyJump(event.target.value)}
                placeholder="bastion"
                autoComplete="off"
                spellCheck={false}
                className="font-mono"
              />
            </Field>
          </DialogBody>
        </form>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="submit" form="ssh-add-host-form">
            新建
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

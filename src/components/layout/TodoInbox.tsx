import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { AlertCircle, Check, X } from "@/components/ui/fluent-icons";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { listen } from "@tauri-apps/api/event";
import { cleanKnownHosts, EC2_SSH_EVENT } from "@/lib/ec2-ssh-api";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import { cn } from "@/lib/utils";
import { addInboxItem, clearInbox, dismissInboxItem, useInboxItems } from "@/lib/todo-inbox";

interface Ec2SshChange {
  machineKey?: string;
  sshHost?: string;
  ok?: boolean;
  ip?: string;
  message?: string;
  oldIp?: string | null;
  knownHostsStale?: boolean;
  knownHostsHashed?: boolean;
}

export function TodoInbox() {
  const items = useInboxItems();
  const navigate = useNavigate();

  useEffect(() => {
    let dispose: (() => void) | undefined;
    let cancelled = false;
    void listen<Ec2SshChange>(EC2_SSH_EVENT, (event) => {
      const payload = event.payload;
      if (!payload?.sshHost || !payload.ok) return;
      addInboxItem({
        id: `ec2-ssh:${payload.machineKey ?? payload.sshHost}:${payload.ip ?? ""}`,
        title: `${payload.sshHost} 的 IP 已更新为 ${payload.ip ?? ""}`,
        detail: "运行中的端口转发隧道仍在用旧地址，重启后生效。",
        route: "/ec2",
      });
      if (payload.knownHostsHashed && !payload.knownHostsStale) {
        addInboxItem({
          id: "known-hosts:hashed",
          title: "known_hosts 里有哈希条目",
          detail: "旧 IP 的条目按哈希保存，无法自动匹配；需要时请手动清理。",
        });
      }
      if (payload.knownHostsStale && payload.oldIp) {
        addInboxItem({
          id: `known-hosts:${payload.oldIp}`,
          title: `known_hosts 里还留着 ${payload.oldIp}`,
          detail: "旧 IP 的主机指纹已经用不上了，清理后 SSH 不会再被旧条目干扰。",
          cleanIp: payload.oldIp,
        });
      }
      notifyOperationSuccess("SSH 主机已同步", `${payload.sshHost} → ${payload.ip ?? ""}`);
    })
      .then((unlisten) => {
        if (cancelled) unlisten();
        else dispose = unlisten;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, []);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="titlebar-control focus-windows text-muted-foreground hover:bg-muted hover:text-foreground relative flex h-full w-[42px] items-center justify-center transition-colors"
          aria-label={items.length ? `待办 ${items.length} 条` : "待办"}
        >
          <AlertCircle className="size-4" />
          {items.length > 0 && (
            <span className="bg-primary text-primary-foreground absolute top-1.5 right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] leading-none">
              {items.length > 9 ? "9+" : items.length}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="border-border flex items-center justify-between border-b px-3 py-2">
          <span className="text-sm font-medium">待办</span>
          {items.length > 0 && (
            <Button type="button" variant="ghost" size="sm" onClick={() => clearInbox()}>
              全部清除
            </Button>
          )}
        </div>
        {items.length === 0 ? (
          <p className="text-muted-foreground flex items-center gap-2 px-3 py-6 text-xs">
            <Check className="size-4" />
            没有待处理的事项
          </p>
        ) : (
          <ul className="max-h-80 overflow-y-auto">
            {items.map((item) => (
              <li key={item.id} className="border-border border-b last:border-b-0">
                <div className="flex items-start gap-2 px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] leading-5 font-medium">{item.title}</p>
                    <p className="text-muted-foreground mt-0.5 text-xs leading-5">{item.detail}</p>
                    {item.cleanIp && (
                      <button
                        type="button"
                        className="text-primary mt-1 mr-3 text-xs hover:underline"
                        onClick={() => {
                          void cleanKnownHosts(item.cleanIp!)
                            .then((removed) => {
                              notifyOperationSuccess("已清理 known_hosts", `移除 ${removed} 条旧条目`);
                              dismissInboxItem(item.id);
                            })
                            .catch((error: unknown) => notifyOperationError("清理失败", error));
                        }}
                      >
                        清理旧条目
                      </button>
                    )}
                    {item.route && (
                      <button
                        type="button"
                        className="text-primary mt-1 text-xs hover:underline"
                        onClick={() => navigate(item.route!)}
                      >
                        去处理
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    aria-label="忽略这条待办"
                    className={cn("text-muted-foreground hover:text-foreground shrink-0 rounded p-1")}
                    onClick={() => dismissInboxItem(item.id)}
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}

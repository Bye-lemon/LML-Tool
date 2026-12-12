import { AlertTriangle, Network, RefreshCw, Terminal } from "@/components/ui/fluent-icons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useDiagnostics } from "@/hooks/useDiagnostics";
import { usePortForwardsQuery } from "@/hooks/usePortForwardQueries";
import { formatError, notifyOperationError } from "@/lib/feedback";
import { openSshSession } from "@/lib/ssh-session-api";
import type { RemoteContainer, RemoteDisk, RemoteListener } from "@/types/diagnostics";

interface DiagnosticsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  alias: string;
}

function clockOf(value: number): string {
  return new Date(value).toLocaleTimeString("zh-CN", { hour12: false });
}

/** 对话框外壳保持无状态；内容只在打开时挂载，避免关着的时候也发查询。 */
export function DiagnosticsDialog({ open, onOpenChange, alias }: DiagnosticsDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">{open ? <DiagnosticsBody alias={alias} /> : null}</DialogContent>
    </Dialog>
  );
}

function DiagnosticsBody({ alias }: { alias: string }) {
  const query = useDiagnostics(alias, true);
  const forwards = usePortForwardsQuery();
  const tunnels = forwards.data ?? [];
  const data = query.data;

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <Network className="size-4" />
          远程诊断 · {alias}
        </DialogTitle>
        <DialogDescription>经 ssh 执行只读命令读取远端状态，不修改远端任何东西。</DialogDescription>
      </DialogHeader>
      <DialogBody className="space-y-3">
        <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
          {data ? (
            <>
              <span>上次刷新 {clockOf(data.fetchedAt)}</span>
              {data.platform && <span>· {data.platform}</span>}
              <span>· 耗时 {(data.durationMs / 1000).toFixed(1)}s</span>
            </>
          ) : (
            <span>正在执行只读命令…</span>
          )}
          <span className="flex-1" />
          <Badge variant="outline">只读</Badge>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {query.isFetching ? <Spinner size="xs" /> : <RefreshCw className="size-3.5" />}
            刷新
          </Button>
        </div>

        {query.isError && (
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertTitle>诊断失败</AlertTitle>
            <AlertDescription>{formatError(query.error)}</AlertDescription>
          </Alert>
        )}

        {query.isLoading ? (
          <div className="space-y-2 py-4">
            {Array.from({ length: 5 }).map((_, index) => (
              <div key={index} className="bg-muted h-3 rounded" />
            ))}
          </div>
        ) : data ? (
          <Tabs defaultValue="ports">
            <TabsList>
              <TabsTrigger value="ports">端口监听 {data.listeners.length}</TabsTrigger>
              <TabsTrigger value="containers">容器 {data.containers.length}</TabsTrigger>
              <TabsTrigger value="disks">磁盘 {data.disks.length}</TabsTrigger>
            </TabsList>
            <TabsContent value="ports" className="pt-2">
              <PortsTable listeners={data.listeners} tunnels={tunnels} />
            </TabsContent>
            <TabsContent value="containers" className="pt-2">
              <ContainersTable containers={data.containers} />
            </TabsContent>
            <TabsContent value="disks" className="pt-2">
              <DisksTable disks={data.disks} />
            </TabsContent>
          </Tabs>
        ) : null}
      </DialogBody>
      <div className="border-border text-muted-foreground flex flex-wrap items-center gap-2 border-t px-4 py-2.5 text-[11px]">
        <span>只执行白名单命令，不改远端状态；需要口令的主机会直接失败。</span>
        <span className="flex-1" />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => void openSshSession(alias).catch((error) => notifyOperationError("打开终端失败", error))}
        >
          <Terminal className="size-3.5" />
          用终端连接
        </Button>
      </div>
    </>
  );
}

const TABLE = "w-full min-w-[520px] border-collapse text-xs";
const TH = "bg-muted/50 text-muted-foreground px-2.5 py-2 text-left font-medium";
const TD = "border-border border-t px-2.5 py-1.5";

function PortsTable({
  listeners,
  tunnels,
}: {
  listeners: RemoteListener[];
  tunnels: { status: string; listenPort: number }[];
}) {
  if (listeners.length === 0) {
    return <Empty text="远端没有监听端口，或者不是 Linux（没有 ss）。" />;
  }
  return (
    <div className="border-border overflow-x-auto rounded-md border">
      <table className={TABLE}>
        <thead>
          <tr>
            <th className={TH}>协议</th>
            <th className={TH}>监听地址</th>
            <th className={TH}>端口</th>
            <th className={TH}>进程</th>
            <th className={TH}>本地映射</th>
          </tr>
        </thead>
        <tbody>
          {listeners.map((listener) => {
            const tunnel = tunnels.find((item) => item.status === "running" && item.listenPort === listener.port);
            return (
              <tr key={`${listener.address}:${listener.port}`}>
                <td className={TD}>{listener.protocol}</td>
                <td className={`${TD} font-mono`}>{listener.address}</td>
                <td className={`${TD} font-mono tabular-nums`}>{listener.port}</td>
                <td className={`${TD} font-mono`}>
                  {listener.process || "—"}
                  {listener.pid ? <span className="text-muted-foreground"> · {listener.pid}</span> : null}
                </td>
                <td className={TD}>
                  {tunnel ? (
                    <span className="inline-flex items-center gap-1.5">
                      <Badge variant="success">已映射</Badge>
                      <span className="text-muted-foreground font-mono">127.0.0.1:{tunnel.listenPort}</span>
                    </span>
                  ) : listener.port < 1024 ? (
                    <span className="text-muted-foreground">系统端口</span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ContainersTable({ containers }: { containers: RemoteContainer[] }) {
  if (containers.length === 0) {
    return <Empty text="没有运行中的容器，或者远端没有 docker。" />;
  }
  return (
    <div className="border-border overflow-x-auto rounded-md border">
      <table className={TABLE}>
        <thead>
          <tr>
            <th className={TH}>名称</th>
            <th className={TH}>镜像</th>
            <th className={TH}>状态</th>
            <th className={TH}>端口</th>
          </tr>
        </thead>
        <tbody>
          {containers.map((container) => (
            <tr key={container.name}>
              <td className={TD}>{container.name}</td>
              <td className={`${TD} font-mono`}>{container.image}</td>
              <td className={TD}>{container.status}</td>
              <td className={`${TD} font-mono`}>{container.ports || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DisksTable({ disks }: { disks: RemoteDisk[] }) {
  if (disks.length === 0) {
    return <Empty text="没有磁盘信息，可能不是 Linux。" />;
  }
  return (
    <div className="border-border overflow-x-auto rounded-md border">
      <table className={TABLE}>
        <thead>
          <tr>
            <th className={TH}>设备</th>
            <th className={TH}>总量</th>
            <th className={TH}>已用</th>
            <th className={TH}>可用</th>
            <th className={TH}>使用率</th>
            <th className={TH}>挂载点</th>
          </tr>
        </thead>
        <tbody>
          {disks.map((disk) => (
            <tr key={`${disk.filesystem}-${disk.mount}`}>
              <td className={`${TD} font-mono`}>{disk.filesystem}</td>
              <td className={`${TD} font-mono`}>{disk.size}</td>
              <td className={`${TD} font-mono`}>{disk.used}</td>
              <td className={`${TD} font-mono`}>{disk.avail}</td>
              <td className={`${TD} font-mono tabular-nums`}>{disk.usePercent}</td>
              <td className={`${TD} font-mono`}>{disk.mount}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="text-muted-foreground py-6 text-center text-xs">{text}</p>;
}

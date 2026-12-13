import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertTriangle, Plus, Unplug } from "@/components/ui/fluent-icons";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt } from "@/components/layout/state-art";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { TunnelDetail } from "@/components/port-forward/TunnelDetail";
import { TunnelList } from "@/components/port-forward/TunnelList";
import { useModals } from "@/components/layout/ConfirmProvider";
import { copyTextToClipboard, formatError, notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import { parseSshConfig } from "@/lib/ssh-config";
import { STATE_COPY } from "@/lib/state-copy";
import { ROUTES } from "@/lib/routes";
import {
  buildCommand,
  draftFromTunnel,
  emptyDraft,
  filterByTab,
  nextFreePort,
  runningCount,
  sameDraft,
  validateDraft,
} from "@/lib/port-forward";
import {
  useKeepPortForward,
  usePortForwardsQuery,
  useSavePortForward,
  useTunnelCommand,
} from "@/hooks/usePortForwardQueries";
import { useSshConfigQuery } from "@/hooks/useSshConfigQueries";
import type { PortForwardDraft, PortForwardTunnel, TunnelTab } from "@/types/port-forward";

const TAB_LABEL: Record<TunnelTab, string> = {
  L: "本地转发",
  R: "远程转发",
  T: "临时隧道",
};

function hostAliases(content: string): string[] {
  if (!content) return [];
  const seen = new Set<string>();
  for (const host of parseSshConfig(content).hosts) {
    for (const pattern of host.patterns) {
      if (!pattern || /[*?!]/.test(pattern)) continue;
      seen.add(pattern);
    }
  }
  return [...seen];
}

export default function PortForwardPage() {
  const navigate = useNavigate();
  const query = usePortForwardsQuery();
  const sshQuery = useSshConfigQuery(null);
  const saveMutation = useSavePortForward();
  const startMutation = useTunnelCommand("start");
  const stopMutation = useTunnelCommand("stop");
  const deleteMutation = useTunnelCommand("delete");
  const keepMutation = useKeepPortForward();
  const { showConfirm } = useModals();

  const [tab, setTab] = useState<TunnelTab>("L");
  const [draft, setDraft] = useState<PortForwardDraft | null>(null);
  const [search, setSearch] = useState("");

  const tunnels = query.data ?? [];
  const hosts = hostAliases(sshQuery.data?.content ?? "");
  const tabTunnels = filterByTab(tunnels, tab);
  const fallback = tabTunnels[0] ?? null;
  const draftTunnel = draft?.id ? (tunnels.find((entry) => entry.id === draft.id) ?? null) : null;
  const edited = draft ?? (fallback ? draftFromTunnel(fallback) : null);
  const shownTunnel = draft ? draftTunnel : fallback;
  const selectedId = draft ? (draft.id ?? null) : (fallback?.id ?? null);
  const dirty = Boolean(
    draft && edited && (!edited.id || !draftTunnel || !sameDraft(edited, draftFromTunnel(draftTunnel))),
  );
  const errors = edited ? validateDraft(edited, tunnels) : {};
  const running = runningCount(tunnels);
  const counts = {
    L: filterByTab(tunnels, "L").length,
    R: filterByTab(tunnels, "R").length,
    T: filterByTab(tunnels, "T").length,
  };
  const needle = search.trim().toLowerCase();
  const items = needle
    ? tabTunnels.filter((tunnel) =>
        `${tunnel.name} ${tunnel.hostAlias} ${tunnel.listenPort} ${tunnel.targetPort}`.toLowerCase().includes(needle),
      )
    : tabTunnels;

  function handleTab(next: string) {
    setTab(next as TunnelTab);
    setSearch("");
    setDraft(null);
  }

  function handleSelect(id: string) {
    const tunnel = tunnels.find((entry) => entry.id === id);
    if (!tunnel) return;
    setDraft(draftFromTunnel(tunnel));
  }

  function handleNew() {
    const direction = tab === "R" ? "R" : "L";
    setDraft({
      ...emptyDraft(direction, tab === "T", nextFreePort(tunnels, direction)),
      hostAlias: hosts[0] ?? "",
    });
  }

  function patchDraft(patch: Partial<PortForwardDraft>) {
    setDraft((current) => {
      const base = current ?? (fallback ? draftFromTunnel(fallback) : null);
      return base ? { ...base, ...patch } : current;
    });
  }

  async function saveDraft(target: PortForwardDraft): Promise<PortForwardTunnel | null> {
    try {
      const saved = await saveMutation.mutateAsync(target);
      setDraft(draftFromTunnel(saved));
      setTab(saved.ephemeral ? "T" : saved.direction);
      notifyOperationSuccess("已保存", saved.name);
      return saved;
    } catch (error) {
      notifyOperationError("保存失败", error);
      return null;
    }
  }

  async function handleStart() {
    if (!edited) return;
    let id = edited.id;
    if (!id || dirty) {
      const saved = await saveDraft(edited);
      if (!saved) return;
      id = saved.id;
    }
    try {
      await startMutation.mutateAsync(id);
    } catch (error) {
      notifyOperationError("启动失败", error);
    }
  }

  async function handleStop() {
    if (!draftTunnel) return;
    try {
      await stopMutation.mutateAsync(draftTunnel.id);
    } catch (error) {
      notifyOperationError("停止失败", error);
    }
  }

  async function handleDelete() {
    if (!draftTunnel) return;
    const confirmed = await showConfirm(
      "删除隧道",
      draftTunnel.ephemeral
        ? `删除临时隧道「${draftTunnel.name}」？它本来就不会保存。`
        : `删除隧道「${draftTunnel.name}」？只移除本机配置，不影响远端服务。`,
      { danger: true, confirmText: "删除" },
    );
    if (!confirmed) return;
    try {
      await deleteMutation.mutateAsync(draftTunnel.id);
      setDraft(null);
      notifyOperationSuccess("已删除隧道");
    } catch (error) {
      notifyOperationError("删除失败", error);
    }
  }

  async function handleKeep() {
    if (!draftTunnel) return;
    try {
      const kept = await keepMutation.mutateAsync(draftTunnel.id);
      setDraft(draftFromTunnel(kept));
      setTab(kept.direction);
      notifyOperationSuccess("已保留为常规隧道", kept.name);
    } catch (error) {
      notifyOperationError("保留失败", error);
    }
  }

  async function handleCopy() {
    if (!edited) return;
    const command = draftTunnel && !dirty ? draftTunnel.command : buildCommand(edited);
    await copyTextToClipboard(command, { successMessage: "命令已复制" });
  }

  return (
    <PageShell wide>
      <ToolPageHead
        title="端口转发"
        help="通过 SSH 主机把一端的端口接到另一端：-L 把服务器端口接到本机，-R 把本机端口接到服务器。应用退出时所有隧道一起断开，服务器上的服务不受影响。"
        lead="本地转发看服务器上的服务，远程转发把本机跑着的服务挂到服务器；临时隧道关掉就散。"
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => navigate(ROUTES.ports)}>
              <Unplug />
              端口占用…
            </Button>
            <Button size="sm" onClick={handleNew}>
              <Plus />
              新建隧道
            </Button>
          </>
        }
      />

      {query.isError && (
        <Alert variant="destructive" className="mb-3">
          <AlertTriangle />
          <AlertTitle>读取隧道失败</AlertTitle>
          <AlertDescription>{formatError(query.error)}</AlertDescription>
        </Alert>
      )}

      <Tabs value={tab} onValueChange={handleTab}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TabsList>
            {(["L", "R", "T"] as const).map((value) => (
              <TabsTrigger key={value} value={value}>
                {TAB_LABEL[value]}
                <span className="text-muted-foreground ml-1 tabular-nums">{counts[value]}</span>
              </TabsTrigger>
            ))}
          </TabsList>
          {tunnels.length > 0 && (
            <span className="text-muted-foreground text-xs">{`${running} 条运行中 · 关闭应用后全部断开`}</span>
          )}
        </div>

        <div className="mt-3 grid gap-3 lg:grid-cols-[300px_minmax(0,1fr)]">
          <Card className="min-w-0">
            <CardContent className="flex flex-col gap-2 p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium">{TAB_LABEL[tab]}</span>
                <span className="text-muted-foreground text-xs tabular-nums">{tabTunnels.length} 条</span>
              </div>
              <Input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="搜索名称、主机或端口"
                aria-label="搜索隧道"
              />
              {tab === "T" && (
                <p className="border-border bg-muted/40 text-muted-foreground rounded-md border border-dashed px-2 py-1.5 text-[11px] leading-5">
                  临时隧道不写入配置，关闭应用后自动消失；「随应用启动」对它们无效。
                </p>
              )}
              {query.isLoading ? (
                <div className="flex justify-center py-8">
                  <Spinner size="sm" label="读取隧道" />
                </div>
              ) : (
                <div className="max-h-[calc(100dvh-20rem)] overflow-y-auto">
                  <TunnelList
                    items={items}
                    selectedId={selectedId}
                    tab={tab}
                    onSelect={handleSelect}
                    emptyAction={
                      <Button variant="outline" size="sm" onClick={handleNew}>
                        <Plus />
                        新建隧道
                      </Button>
                    }
                  />
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="min-w-0 overflow-hidden">
            <CardContent className="p-0">
              {edited ? (
                <TunnelDetail
                  tunnel={shownTunnel}
                  draft={edited}
                  errors={errors}
                  dirty={dirty}
                  hosts={hosts}
                  saving={saveMutation.isPending}
                  starting={startMutation.isPending}
                  onDraft={patchDraft}
                  onSave={() => void saveDraft(edited)}
                  onStart={() => void handleStart()}
                  onStop={() => void handleStop()}
                  onDelete={() => void handleDelete()}
                  onKeep={() => void handleKeep()}
                  onCopy={() => void handleCopy()}
                />
              ) : tunnels.length === 0 ? (
                <div className="p-4">
                  <EmptyState
                    className="py-10"
                    illustration={<DrawerArt className="w-[160px]" />}
                    title={STATE_COPY.empty.title}
                    description="建一条隧道，把服务器端口接到本机，或反过来。"
                    quote={STATE_COPY.empty.quote}
                    quoteBy={STATE_COPY.empty.quoteBy}
                  />
                </div>
              ) : (
                <div className="py-10">
                  <EmptyState
                    icon={Unplug}
                    title="选择一条隧道"
                    description="从左侧选择，或新建一条；服务器上的服务不会因此暴露到公网。"
                  />
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </Tabs>
    </PageShell>
  );
}

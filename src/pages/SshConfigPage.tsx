import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, FolderOpen, KeyRound, RefreshCw, Save } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { AddHostDialog } from "@/components/ssh-config/AddHostDialog";
import { SshHostForm } from "@/components/ssh-config/HostForm";
import { SshHostList } from "@/components/ssh-config/HostList";
import { SavePreviewDialog } from "@/components/ssh-config/SavePreviewDialog";
import { SshSourceEditor } from "@/components/ssh-config/SourceEditor";
import { EmptyState } from "@/components/layout/EmptyState";
import { PageShell } from "@/components/layout/PageShell";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { WorkbenchSplit } from "@/components/ui/workbench-split";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useModals } from "@/components/layout/ConfirmProvider";
import { useSaveSshConfigMutation, useSshConfigQuery } from "@/hooks/useSshConfigQueries";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import {
  appendHost,
  duplicateHost,
  hostLabel,
  normalizeSshConfig,
  parseSshConfig,
  removeHost,
  setHostField,
  setHostPatterns,
  validateSshConfig,
  type SshHostDraft,
} from "@/lib/ssh-config";
import { queryKeys } from "@/lib/query-client";
import { revealSshConfigDirectory } from "@/lib/tauri-commands";
import type { SshConfigSnapshot } from "@/types/ssh-config";

type EditorTab = "form" | "source";

export default function SshConfigPage() {
  const query = useSshConfigQuery();
  const saveMutation = useSaveSshConfigMutation();
  const { showConfirm } = useModals();
  const client = useQueryClient();

  const [snapshot, setSnapshot] = useState<SshConfigSnapshot | null>(null);
  const [text, setText] = useState("");
  const [baseline, setBaseline] = useState("");
  const [eol, setEol] = useState<"\n" | "\r\n">("\n");
  const [selectedAlias, setSelectedAlias] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<EditorTab>("form");
  const [addOpen, setAddOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const appliedRevision = useRef<string | null>(null);

  const applySnapshot = useCallback((data: SshConfigSnapshot) => {
    const normalized = normalizeSshConfig(data.content);
    appliedRevision.current = data.revision;
    setSnapshot(data);
    setText(normalized.text);
    setBaseline(normalized.text);
    setEol(normalized.eol);
    setSelectedAlias(null);
    setConflict(false);
  }, []);

  useEffect(() => {
    const data = query.data;
    if (!data || data.revision === appliedRevision.current) return;
    applySnapshot(data);
  }, [query.data, applySnapshot]);

  const document = useMemo(() => parseSshConfig(text), [text]);
  const issues = useMemo(() => validateSshConfig(document), [document]);
  const dirty = snapshot !== null && text !== baseline;
  useUnsavedChanges(dirty);

  const selectedHost = useMemo(() => {
    if (!document.hosts.length) return null;
    if (selectedAlias) {
      const key = selectedAlias;
      const found = document.hosts.find((host) => host.patterns.join(" ") === key || host.patterns[0] === key);
      if (found) return found;
    }
    return document.hosts[0];
  }, [document, selectedAlias]);

  const selectedIndex = selectedHost ? document.hosts.indexOf(selectedHost) : -1;
  const hasErrors = issues.some((issue) => issue.severity === "error");
  const matchBlocks = document.blocks.filter((block) => block.kind === "match");
  const globalDirectives = document.blocks[0]?.directives ?? [];

  const reload = useCallback(async () => {
    if (dirty) {
      const confirmed = await showConfirm("重新加载", "未保存的修改将丢失，磁盘上的最新内容会覆盖编辑器。", {
        danger: true,
        confirmText: "重新加载",
      });
      if (!confirmed) return;
    }
    const result = await query.refetch();
    if (result.error) {
      notifyOperationError("重新加载失败", result.error);
      return;
    }
    if (result.data) applySnapshot(result.data);
  }, [applySnapshot, dirty, query, showConfirm]);

  const reveal = useCallback(async () => {
    if (!snapshot) return;
    try {
      await revealSshConfigDirectory(snapshot.directory);
    } catch (error) {
      notifyOperationError("打开目录失败", error);
    }
  }, [snapshot]);

  const changeField = useCallback(
    (key: string, value: string) => {
      if (selectedIndex < 0) return;
      setText((current) => setHostField(current, selectedIndex, key, value));
    },
    [selectedIndex],
  );

  const changePatterns = useCallback(
    (patterns: string[]) => {
      if (selectedIndex < 0 || !patterns.length) return;
      setText((current) => setHostPatterns(current, selectedIndex, patterns));
      setSelectedAlias(patterns.join(" "));
    },
    [selectedIndex],
  );

  const addHost = useCallback(
    (draft: SshHostDraft) => {
      const result = appendHost(text, draft);
      if (!result.alias) return;
      setText(result.text);
      setSelectedAlias(result.alias);
      setAddOpen(false);
      setTab("form");
    },
    [text],
  );

  const copyHost = useCallback(() => {
    if (selectedIndex < 0) return;
    const result = duplicateHost(text, selectedIndex);
    if (!result.alias) return;
    setText(result.text);
    setSelectedAlias(result.alias);
  }, [selectedIndex, text]);

  const deleteHost = useCallback(async () => {
    if (!selectedHost || selectedIndex < 0) return;
    const last = selectedHost.directives[selectedHost.directives.length - 1];
    const end = last ? last.line + 1 : selectedHost.headerLine + 1;
    const confirmed = await showConfirm(
      "删除主机",
      "将删除 Host " +
        hostLabel(selectedHost) +
        " 的 " +
        (end - selectedHost.startLine) +
        " 行配置。保存后才会写入磁盘，并自动备份原文件。",
      { danger: true, confirmText: "删除" },
    );
    if (!confirmed) return;
    setText((current) => removeHost(current, selectedIndex));
    setSelectedAlias(null);
  }, [selectedHost, selectedIndex, showConfirm]);

  const openSave = useCallback(() => {
    if (!dirty) return;
    if (hasErrors) {
      const error = issues.find((issue) => issue.severity === "error");
      notifyOperationError("还有错误未修正", error?.message ?? "请先修正配置错误。");
      return;
    }
    setConflict(false);
    setSaveOpen(true);
  }, [dirty, hasErrors, issues]);

  const save = useCallback(
    async (force: boolean) => {
      if (!snapshot) return;
      setSaving(true);
      try {
        const content = eol === "\r\n" ? text.replace(/\n/g, "\r\n") : text;
        const result = await saveMutation.mutateAsync({
          content,
          expectedRevision: snapshot.revision,
          force,
        });
        if (result.status === "conflict") {
          setConflict(true);
          return;
        }
        const next: SshConfigSnapshot = {
          ...snapshot,
          content,
          revision: result.revision,
          exists: true,
          size: result.bytes,
        };
        appliedRevision.current = result.revision;
        setSnapshot(next);
        setBaseline(text);
        setConflict(false);
        setSaveOpen(false);
        client.setQueryData(queryKeys.sshConfig.snapshot, next);
        notifyOperationSuccess(
          "已保存 SSH 配置",
          result.backupPath ? "备份：" + result.backupPath : result.created ? "已创建新文件" : "内容未变化",
        );
      } catch (error) {
        notifyOperationError("保存失败", error);
      } finally {
        setSaving(false);
      }
    },
    [client, eol, saveMutation, snapshot, text],
  );

  const reloadAfterConflict = useCallback(async () => {
    setSaveOpen(false);
    setConflict(false);
    const result = await query.refetch();
    if (result.error) {
      notifyOperationError("重新加载失败", result.error);
      return;
    }
    if (result.data) applySnapshot(result.data);
  }, [applySnapshot, query]);

  if (query.isPending) {
    return (
      <PageShell wide>
        <ToolPageHead title="SSH 配置" lead="正在读取 ~/.ssh/config…" />
        <div className="text-muted-foreground flex items-center gap-2 p-4 text-sm">
          <Spinner />
          读取中…
        </div>
      </PageShell>
    );
  }

  if (query.isError) {
    return (
      <PageShell wide>
        <ToolPageHead title="SSH 配置" lead="管理 ~/.ssh/config 的主机条目。" />
        <QueryErrorState title="无法读取 SSH 配置" error={query.error} onRetry={() => void query.refetch()} />
      </PageShell>
    );
  }

  return (
    <PageShell wide>
      <ToolPageHead
        title="SSH 配置"
        lead="管理 ~/.ssh/config 的主机条目。表单只修改涉及的指令，注释和其他指令保持原样。"
        help="读取和写入当前 Windows 用户的 OpenSSH 配置。Include 指向的其他文件不在本页编辑；保存前会备份到 ~/.lml-tool/backups/ssh-config。"
        note={snapshot?.path}
        actions={
          <>
            {dirty && <Badge variant="warning">未保存</Badge>}
            <Button type="button" variant="outline" size="sm" onClick={() => void reload()}>
              <RefreshCw />
              重新加载
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => void reveal()} disabled={!snapshot}>
              <FolderOpen />
              打开目录
            </Button>
            <Button type="button" size="sm" onClick={openSave} disabled={!dirty || saving}>
              <Save />
              保存
            </Button>
          </>
        }
      />

      {issues.length > 0 && (
        <Alert variant={hasErrors ? "destructive" : "warning"} className="mb-3">
          <AlertTriangle />
          <AlertTitle>{hasErrors ? "需要先修正错误" : "配置检查提示"}</AlertTitle>
          <AlertDescription>
            <ul className="list-disc space-y-1 pl-4">
              {issues.slice(0, 4).map((issue, index) => (
                <li key={issue.code + "-" + index}>{issue.message}</li>
              ))}
            </ul>
            {issues.length > 4 && <p className="mt-1">还有 {issues.length - 4} 条提示。</p>}
          </AlertDescription>
        </Alert>
      )}

      {document.includes.length > 0 && (
        <p className="text-muted-foreground mb-3 text-xs break-all">
          发现 {document.includes.length} 个 Include：
          {document.includes.map((include) => include.value).join("；")}。本页只编辑主配置，Include
          的文件请在原文或外部编辑。
        </p>
      )}

      <WorkbenchSplit
        storageKey="ssh-config"
        label="调整主机列表与配置编辑区宽度"
        defaultRatio={34}
        minFirst={260}
        minSecond={440}
        className="items-stretch"
      >
        <Card className="flex min-h-0 flex-1 flex-col overflow-hidden group-data-[layout=horizontal]/workbench:max-h-[calc(100dvh-12rem)]">
          <CardContent className="flex min-h-0 flex-1 flex-col gap-3 p-3">
            <SshHostList
              hosts={document.hosts}
              selectedId={selectedHost?.id ?? null}
              issues={issues}
              search={search}
              onSearchChange={setSearch}
              onSelect={(host) => setSelectedAlias(host.patterns.join(" "))}
              onAdd={() => setAddOpen(true)}
            />

            {matchBlocks.length > 0 && (
              <div className="shrink-0 border-t pt-3">
                <p className="text-muted-foreground text-xs">Match 条件块 {matchBlocks.length} 个 · 在原文中维护</p>
                <ul className="mt-1 space-y-1 font-mono text-xs">
                  {matchBlocks.slice(0, 5).map((block) => (
                    <li key={block.id} className="truncate">
                      第 {block.startLine + 1} 行：{block.header}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {globalDirectives.length > 0 && (
              <p className="text-muted-foreground shrink-0 border-t pt-3 text-xs">
                全局指令 {globalDirectives.length} 条 · 在原文中维护
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="flex min-h-0 flex-1 flex-col overflow-hidden group-data-[layout=horizontal]/workbench:max-h-[calc(100dvh-12rem)]">
          <CardContent className="flex min-h-0 flex-1 flex-col p-3">
            <Tabs
              value={tab}
              onValueChange={(value) => setTab(value as EditorTab)}
              className="flex min-h-0 flex-1 flex-col"
            >
              <div className="flex items-center justify-between gap-2">
                <TabsList>
                  <TabsTrigger value="form">表单</TabsTrigger>
                  <TabsTrigger value="source">原文</TabsTrigger>
                </TabsList>
                <span className="text-muted-foreground text-xs">
                  {dirty ? "未保存" : "已同步"} · {document.lines.length} 行
                </span>
              </div>

              <TabsContent value="form" className="mt-3 min-h-0 flex-1 overflow-y-auto pr-1">
                {selectedHost ? (
                  <SshHostForm
                    key={selectedHost.id}
                    host={selectedHost}
                    issues={issues}
                    onChangeField={changeField}
                    onChangePatterns={changePatterns}
                    onDuplicate={copyHost}
                    onDelete={() => void deleteHost()}
                    onShowSource={() => setTab("source")}
                  />
                ) : (
                  <EmptyState
                    icon={KeyRound}
                    title="选择一台主机"
                    description="从左侧选择一台主机，或新建一台开始编辑。"
                    action={
                      <Button type="button" size="sm" onClick={() => setAddOpen(true)}>
                        新建主机
                      </Button>
                    }
                  />
                )}
              </TabsContent>

              <TabsContent value="source" className="mt-3 min-h-0 flex-1">
                <SshSourceEditor value={text} onChange={setText} />
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      </WorkbenchSplit>

      {addOpen && (
        <AddHostDialog
          onOpenChange={setAddOpen}
          existingPatterns={document.hosts.flatMap((host) => host.patterns)}
          onAdd={addHost}
        />
      )}

      <SavePreviewDialog
        open={saveOpen}
        onOpenChange={(open) => {
          setSaveOpen(open);
          if (!open && !saving) setConflict(false);
        }}
        path={snapshot?.path ?? ""}
        backupDirectory={snapshot?.backupDirectory ?? ""}
        before={baseline}
        after={text}
        beforeHosts={parseSshConfig(baseline).hosts.length}
        afterHosts={document.hosts.length}
        issueCount={issues.length}
        conflict={conflict}
        saving={saving}
        onSave={(force) => void save(force)}
        onReload={() => void reloadAfterConflict()}
      />
    </PageShell>
  );
}

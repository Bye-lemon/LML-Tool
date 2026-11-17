import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, FileText, FolderOpen, KeyRound, RefreshCw, Save } from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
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
  hostBlockEnd,
  hostLabel,
  normalizeSshConfig,
  parseSshConfig,
  removeEmptyDirectives,
  removeHost,
  replaceDirectiveValueAtLine,
  replaceHostPatternsAtLine,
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
  const [configPath, setConfigPath] = useState<string | null>(null);
  const query = useSshConfigQuery(configPath);
  const saveMutation = useSaveSshConfigMutation();
  const { showConfirm } = useModals();
  const client = useQueryClient();

  const [snapshot, setSnapshot] = useState<SshConfigSnapshot | null>(null);
  const [text, setText] = useState("");
  const textRef = useRef("");
  const [analysisText, setAnalysisText] = useState("");
  const [baseline, setBaseline] = useState("");
  const [eol, setEol] = useState<"\n" | "\r\n">("\n");
  const [selectedAlias, setSelectedAlias] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<EditorTab>("form");
  const [addOpen, setAddOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reloading, setReloading] = useState(false);
  const appliedKey = useRef<string | null>(null);

  const applySnapshot = useCallback((data: SshConfigSnapshot) => {
    const normalized = normalizeSshConfig(data.content);
    appliedKey.current = data.path + "\0" + data.revision;
    setSnapshot(data);
    textRef.current = normalized.text;
    setText(normalized.text);
    setAnalysisText(normalized.text);
    setBaseline(normalized.text);
    setEol(normalized.eol);
    setSelectedAlias(null);
    setConflict(false);
  }, []);

  useEffect(() => {
    const data = query.data;
    if (!data || data.path + "\0" + data.revision === appliedKey.current) return;
    applySnapshot(data);
  }, [query.data, applySnapshot]);

  // 输入先落到 text；解析与校验延后合并，避免大文件每次击键都重扫全文。
  useEffect(() => {
    if (analysisText === text) return;
    const timer = window.setTimeout(() => setAnalysisText(text), 120);
    return () => window.clearTimeout(timer);
  }, [analysisText, text]);

  const document = useMemo(() => parseSshConfig(analysisText), [analysisText]);
  const baselineDocument = useMemo(() => parseSshConfig(baseline), [baseline]);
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

  const chooseConfigFile = useCallback(async () => {
    if (dirty) {
      const confirmed = await showConfirm("切换配置文件", "未保存的修改将丢失，选择另一个文件会替换当前编辑器内容。", {
        danger: true,
        confirmText: "继续选择",
      });
      if (!confirmed) return;
    }
    try {
      const selected = await open({
        title: "选择 SSH 配置文件",
        defaultPath: snapshot?.directory,
        multiple: false,
        directory: false,
      });
      if (typeof selected !== "string" || selected === snapshot?.path) return;
      setConfigPath(selected);
    } catch (error) {
      notifyOperationError("选择配置文件失败", error);
    }
  }, [dirty, showConfirm, snapshot]);

  const resetToDefaultConfig = useCallback(async () => {
    if (configPath === null) return;
    if (dirty) {
      const confirmed = await showConfirm(
        "使用默认配置",
        "未保存的修改将丢失，编辑器会切换回当前用户的 ~/.ssh/config。",
        {
          danger: true,
          confirmText: "切换",
        },
      );
      if (!confirmed) return;
    }
    setConfigPath(null);
  }, [configPath, dirty, showConfirm]);

  const updateText = useCallback((next: string) => {
    textRef.current = next;
    setText(next);
  }, []);

  const switchTab = useCallback(
    (next: EditorTab) => {
      if (next === "form" && analysisText !== text) setAnalysisText(text);
      setTab(next);
    },
    [analysisText, text],
  );

  const changeField = useCallback(
    (key: string, value: string, occurrenceIndex = 0, targetLine?: number) => {
      if (selectedIndex < 0) return;
      if (targetLine !== undefined) {
        updateText(replaceDirectiveValueAtLine(textRef.current, targetLine, key, value));
        return;
      }
      // 新增或删除指令会改变行号，立即重解析，让表单拿到新的行号。
      const next = setHostField(textRef.current, selectedIndex, key, value, occurrenceIndex);
      if (next === textRef.current) return;
      updateText(next);
      setAnalysisText(next);
    },
    [selectedIndex, updateText],
  );

  const changePatterns = useCallback(
    (patterns: string[], headerLine?: number) => {
      if (selectedIndex < 0 || !patterns.length) return;
      if (headerLine !== undefined) {
        updateText(replaceHostPatternsAtLine(textRef.current, headerLine, patterns));
      } else {
        const next = setHostPatterns(textRef.current, selectedIndex, patterns);
        updateText(next);
        setAnalysisText(next);
      }
      setSelectedAlias(patterns.join(" "));
    },
    [selectedIndex, updateText],
  );

  const addHost = useCallback(
    (draft: SshHostDraft) => {
      const result = appendHost(textRef.current, draft);
      if (!result.alias) return;
      updateText(result.text);
      setAnalysisText(result.text);
      setSelectedAlias(result.alias);
      setAddOpen(false);
      setTab("form");
    },
    [updateText],
  );

  const copyHost = useCallback(() => {
    if (selectedIndex < 0) return;
    const result = duplicateHost(textRef.current, selectedIndex);
    if (!result.alias) return;
    updateText(result.text);
    setAnalysisText(result.text);
    setSelectedAlias(result.alias);
  }, [selectedIndex, updateText]);

  const deleteHost = useCallback(async () => {
    if (!selectedHost || selectedIndex < 0) return;
    const end = hostBlockEnd(document, selectedHost);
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
    const next = removeHost(textRef.current, selectedIndex);
    updateText(next);
    setAnalysisText(next);
    setSelectedAlias(null);
  }, [document, selectedHost, selectedIndex, showConfirm, updateText]);

  const openSave = useCallback(() => {
    if (!dirty) return;
    // 多 IdentityFile 清空时表单会保留占位行；保存前统一删除，避免写回空指令。
    const current = removeEmptyDirectives(textRef.current, "IdentityFile");
    if (current !== textRef.current) {
      updateText(current);
    }
    if (analysisText !== current) setAnalysisText(current);
    const currentIssues = validateSshConfig(parseSshConfig(current));
    const error = currentIssues.find((issue) => issue.severity === "error");
    if (error) {
      notifyOperationError("还有错误未修正", error.message);
      return;
    }
    setConflict(false);
    setSaveOpen(true);
  }, [analysisText, dirty, updateText]);

  const save = useCallback(
    async (force: boolean) => {
      if (!snapshot) return;
      setSaving(true);
      try {
        const current = textRef.current;
        const content = eol === "\r\n" ? current.replace(/\n/g, "\r\n") : current;
        const result = await saveMutation.mutateAsync({
          path: configPath,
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
        appliedKey.current = next.path + "\0" + result.revision;
        setSnapshot(next);
        setBaseline(current);
        setConflict(false);
        setSaveOpen(false);
        client.setQueryData(queryKeys.sshConfig.snapshot(configPath), next);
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
    [client, configPath, eol, saveMutation, snapshot],
  );

  const reloadAfterConflict = useCallback(async () => {
    if (reloading) return;
    setReloading(true);
    try {
      const result = await query.refetch();
      if (result.error) {
        notifyOperationError("重新加载失败", result.error);
        return;
      }
      if (result.data) {
        applySnapshot(result.data);
        setSaveOpen(false);
      }
    } finally {
      setReloading(false);
    }
  }, [applySnapshot, query, reloading]);

  if (query.isPending) {
    return (
      <PageShell wide>
        <ToolPageHead title="SSH 配置" lead="正在读取 SSH 配置…" />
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
        <ToolPageHead
          title="SSH 配置"
          lead="无法读取当前 SSH 配置文件。"
          actions={
            <>
              <Button type="button" variant="outline" size="sm" onClick={() => void chooseConfigFile()}>
                <FileText />
                选择文件
              </Button>
              {configPath !== null && (
                <Button type="button" variant="ghost" size="sm" onClick={() => void resetToDefaultConfig()}>
                  默认配置
                </Button>
              )}
            </>
          }
        />
        <QueryErrorState title="无法读取 SSH 配置" error={query.error} onRetry={() => void query.refetch()} />
      </PageShell>
    );
  }

  return (
    <PageShell wide>
      <ToolPageHead
        title="SSH 配置"
        lead="管理当前 SSH 配置文件的主机条目。表单只修改涉及的指令，注释和其他指令保持原样。"
        help="默认读取当前用户的 ~/.ssh/config，也可以选择其他 OpenSSH 配置文件。Include 指向的其他文件不在本页编辑；保存前会备份。"
        note={snapshot?.path}
        actions={
          <>
            {dirty && <Badge variant="warning">未保存</Badge>}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void chooseConfigFile()}
              disabled={saving || reloading}
            >
              <FileText />
              选择文件
            </Button>
            {configPath !== null && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => void resetToDefaultConfig()}
                disabled={saving || reloading}
              >
                默认配置
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void reload()}
              disabled={saving || reloading}
            >
              <RefreshCw />
              重新加载
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => void reveal()} disabled={!snapshot}>
              <FolderOpen />
              打开目录
            </Button>
            <Button type="button" size="sm" onClick={openSave} disabled={!dirty || saving || reloading}>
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
              onValueChange={(value) => switchTab(value as EditorTab)}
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
                <SshSourceEditor value={text} onChange={updateText} />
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
          if (!open && !saving && !reloading) setConflict(false);
        }}
        path={snapshot?.path ?? ""}
        backupDirectory={snapshot?.backupDirectory ?? ""}
        before={baseline}
        after={text}
        beforeHosts={baselineDocument.hosts.length}
        afterHosts={document.hosts.length}
        issueCount={issues.length}
        conflict={conflict}
        saving={saving}
        reloading={reloading}
        onSave={(force) => void save(force)}
        onReload={() => void reloadAfterConflict()}
      />
    </PageShell>
  );
}

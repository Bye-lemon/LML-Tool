import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  Download,
  FolderInput,
  FolderOpen,
  GitBranch,
  Import,
  Puzzle,
  RefreshCw,
  Search,
  Send,
  Unlink,
  X,
} from "lucide-react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { EmptyState } from "@/components/layout/EmptyState";
import { TablePageSkeleton } from "@/components/layout/PageSkeletons";
import { useModals } from "@/components/layout/ConfirmProvider";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { MonospacePath } from "@/components/ui/path-display";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { notifyOperationError, notifyOperationSuccess, queryErrorDescription } from "@/lib/feedback";
import { toast } from "@/lib/toast";
import {
  skillRegistryApi,
  skillRegistryQuery,
  type IssueInfo,
  type SkillClass,
  type SkillInfo,
  type UpdateReport,
} from "@/lib/skill-registry/api";
import { isTauriRuntime } from "@/lib/tools-constants";
import { cn } from "@/lib/utils";
import { AddUpstreamDialog } from "@/pages/agent/skills/AddUpstreamDialog";
import { DistributeDialog } from "@/pages/agent/skills/DistributeDialog";
import { ExportDialog } from "@/pages/agent/skills/ExportDialog";
import { ImportDialog } from "@/pages/agent/skills/ImportDialog";
import { ImportPathDialog } from "@/pages/agent/skills/ImportPathDialog";
import { PruneDialog } from "@/pages/agent/skills/PruneDialog";
import { SkillDetailSheet } from "@/pages/agent/skills/SkillDetailSheet";
import { SkillTable } from "@/pages/agent/skills/SkillTable";
import { UpstreamTable } from "@/pages/agent/skills/UpstreamTable";
import { formatBytes, groupUpstreams, issueTotal, targetLabel } from "@/pages/agent/skills/labels";

const PAGE_HELP = "内容以仓库目录为准；分发只在目标目录建立或改指 junction，不复制文件；撤销链接不删除仓库内容。";

type ClassFilter = "all" | SkillClass;
type StatusFilter = "all" | "issues" | "unlinked";
type SkillView = "skills" | "upstreams";

function Metric({ label, value, tone }: { label: string; value: number; tone?: "warning" }) {
  return (
    <div className="flex items-baseline gap-2">
      <span className="text-muted-foreground text-xs">{label}</span>
      <span
        className={cn(
          "font-mono text-sm font-medium tabular-nums",
          tone === "warning" && value > 0 ? "text-warning" : undefined,
        )}
      >
        {value}
      </span>
    </div>
  );
}

export default function SkillManagementPage() {
  const native = isTauriRuntime();
  const client = useQueryClient();
  const { showConfirm } = useModals();
  const [query, setQuery] = useState("");
  const [classFilter, setClassFilter] = useState<ClassFilter>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [selected, setSelected] = useState<string | null>(null);
  const [distributeScope, setDistributeScope] = useState<{ names: string[] | null; targets?: string[] } | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importPathOpen, setImportPathOpen] = useState(false);
  const [addUpstreamOpen, setAddUpstreamOpen] = useState(false);
  const [pruneOpen, setPruneOpen] = useState(false);
  const [view, setView] = useState<SkillView>("skills");
  const [rootBusy, setRootBusy] = useState(false);
  const [dismissedWarning, setDismissedWarning] = useState<string | null>(null);
  const [updateReport, setUpdateReport] = useState<UpdateReport | null>(null);
  const [checking, setChecking] = useState(false);

  const snapshot = useQuery({
    queryKey: skillRegistryQuery.snapshot,
    queryFn: () => skillRegistryApi.snapshot(),
    enabled: native,
    retry: false,
    staleTime: 15000,
    refetchOnWindowFocus: false,
  });

  const data = snapshot.data;
  const skills = data?.skills ?? [];
  const config = data?.config;
  const targets = config?.targets ?? [];
  const deliveredWarning = config?.warning ?? null;
  const warning = deliveredWarning && deliveredWarning !== dismissedWarning ? deliveredWarning : null;
  const issuesBySkill = new Map<string, IssueInfo[]>();
  for (const issue of data?.issues ?? []) {
    if (!issue.skill) continue;
    const list = issuesBySkill.get(issue.skill);
    if (list) list.push(issue);
    else issuesBySkill.set(issue.skill, [issue]);
  }

  const term = query.trim().toLowerCase();
  const searched = term
    ? skills.filter((skill) => `${skill.name} ${skill.description ?? ""}`.toLowerCase().includes(term))
    : skills;
  const filtered = searched
    .filter((skill) => {
      if (classFilter !== "all" && skill.class !== classFilter) return false;
      if (statusFilter === "issues" && issueTotal(skill) === 0) return false;
      if (statusFilter === "unlinked" && skill.links.some((link) => link.state === "linked")) return false;
      return true;
    })
    .sort((left, right) => left.name.localeCompare(right.name));
  const upstreamGroups = groupUpstreams(searched);
  const repositoryIssues = (data?.issues ?? []).filter((issue) => issue.skill === null);
  const activeSkill = skills.find((skill) => skill.name === selected) ?? null;

  async function changeRoot() {
    setRootBusy(true);
    try {
      const picked = await openDialog({ directory: true, multiple: false, title: "选择技能仓库根目录" });
      const root = Array.isArray(picked) ? picked[0] : picked;
      if (!root) return;
      await skillRegistryApi.setRoot(root);
      setUpdateReport(null);
      await client.invalidateQueries({ queryKey: skillRegistryQuery.snapshot });
      notifyOperationSuccess("已切换技能仓库", root);
    } catch (failure) {
      notifyOperationError("切换仓库失败", failure);
    } finally {
      setRootBusy(false);
    }
  }

  async function unlinkSkill(skill: SkillInfo) {
    const removable = skill.links.filter((link) => link.state !== "missing").map((link) => link.target);
    if (removable.length === 0) return;
    const scope = removable.map((target) => targetLabel(target, targets)).join("、");
    const ok = await showConfirm(
      "撤销技能链接",
      `将从 ${scope} 撤销「${skill.name}」的链接；指向其他工具的链接会跳过。仓库内容不会被删除。`,
      { confirmText: "撤销链接", danger: true },
    );
    if (!ok) return;
    try {
      const report = await skillRegistryApi.unlink([skill.name], removable);
      await client.invalidateQueries({ queryKey: skillRegistryQuery.snapshot });
      const summary = `移除 ${report.removed} · 冲突 ${report.conflicts} · 失败 ${report.failed}`;
      if (report.failed > 0) {
        toast.error("撤销未全部完成", summary);
      } else if (report.conflicts > 0) {
        toast.info("已撤销部分链接", `${summary}；冲突项未改动`);
      } else if (report.removed > 0) {
        notifyOperationSuccess("已撤销链接", summary);
      } else {
        toast.info("没有可撤销的链接", summary);
      }
    } catch (failure) {
      notifyOperationError("撤销链接失败", failure);
    }
  }

  async function recordBaseline(skill: SkillInfo) {
    const ok = await showConfirm(
      "记录基线",
      `将按「${skill.name}」当前的文件数与体积重写 lock.json 记录；此后内容再变化会重新标记为「与 lock 不一致」。`,
      { confirmText: "记录基线" },
    );
    if (!ok) return;
    try {
      const report = await skillRegistryApi.recordBaseline([skill.name]);
      await client.invalidateQueries({ queryKey: skillRegistryQuery.snapshot });
      const action = report.actions[0];
      if (report.failed > 0 || !action?.ok) {
        toast.error("记录基线失败", action?.message ?? "lock.json 未写入");
        return;
      }
      notifyOperationSuccess(
        "已记录基线",
        `${action.beforeFiles} → ${action.afterFiles} 个文件 · ${formatBytes(action.beforeBytes)} → ${formatBytes(action.afterBytes)}`,
      );
    } catch (failure) {
      notifyOperationError("记录基线失败", failure);
    }
  }

  async function checkUpdates() {
    setChecking(true);
    try {
      const report = await skillRegistryApi.checkUpdates();
      setUpdateReport(report);
      if (report.problem) {
        toast.error("无法检查更新", report.problem);
        return;
      }
      const available = report.counts.reduce((sum, item) => sum + item.updateAvailable, 0);
      const unreachable = report.counts.reduce((sum, item) => sum + item.unreachable, 0);
      if (available > 0) {
        toast.info("发现可更新的技能", `${available} 个技能的上游内容与记录不同`);
      } else if (unreachable > 0) {
        toast.info("部分上游无法访问", `${unreachable} 个技能未能查询，其余与记录一致`);
      } else {
        notifyOperationSuccess("上游没有新提交", "带上游的技能都与 lock.json 记录一致");
      }
    } catch (failure) {
      notifyOperationError("检查更新失败", failure);
    } finally {
      setChecking(false);
    }
  }

  const head = (
    <ToolPageHead
      title="Skill 管理"
      help={PAGE_HELP}
      actions={
        <>
          <Button
            variant="outline"
            size="sm"
            disabled={!native || snapshot.isFetching}
            onClick={() => void snapshot.refetch()}
          >
            <RefreshCw className={cn("size-4", snapshot.isFetching && "animate-spin")} />
            刷新
          </Button>
          <Button variant="outline" size="sm" disabled={!native} onClick={() => setImportOpen(true)}>
            <Import className="size-4" />从 Harness 导入
          </Button>
          <Button variant="outline" size="sm" disabled={!native} onClick={() => setImportPathOpen(true)}>
            <FolderInput className="size-4" />
            导入本地
          </Button>
          <Button variant="outline" size="sm" disabled={!native} onClick={() => setAddUpstreamOpen(true)}>
            <GitBranch className="size-4" />
            添加上游
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!native || skills.length === 0}
            onClick={() => setDistributeScope({ names: null })}
          >
            <Send className="size-4" />
            分发
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!native || targets.length === 0}
            onClick={() => setPruneOpen(true)}
          >
            <Unlink className="size-4" />
            清理断链
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!native || skills.length === 0}
            onClick={() => setExportOpen(true)}
          >
            <Download className="size-4" />
            导出
          </Button>
        </>
      }
    />
  );

  if (!native) {
    return (
      <PageShell wide>
        {head}
        <p className="text-warning mb-4 rounded-lg border p-4 text-sm">
          请在 Tauri 桌面应用中使用此工具。浏览器页面无法读取本机技能仓库与链接状态。
        </p>
      </PageShell>
    );
  }

  if (snapshot.isLoading) {
    return (
      <PageShell wide>
        <TablePageSkeleton rows={6} />
      </PageShell>
    );
  }

  if (snapshot.error) {
    return (
      <PageShell wide>
        {head}
        <EmptyState
          variant="error"
          icon={Puzzle}
          title="读取技能仓库失败"
          description={queryErrorDescription(snapshot.error)}
          action={
            <Button variant="outline" size="sm" onClick={() => void snapshot.refetch()}>
              重试
            </Button>
          }
        />
      </PageShell>
    );
  }

  return (
    <PageShell wide>
      {head}
      {warning && (
        <div
          role="alert"
          className="border-warning/30 bg-warning-surface text-warning mb-3 flex items-start gap-2 rounded-lg border px-3 py-2 text-sm"
        >
          <div className="min-w-0 flex-1">
            <p>注册表配置损坏，已备份并回落到默认目录</p>
            <p className="mt-1 text-xs break-words">{warning}</p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6 shrink-0"
            aria-label="关闭提示"
            title="关闭提示"
            onClick={() => setDismissedWarning(deliveredWarning)}
          >
            <X className="size-3.5" />
          </Button>
        </div>
      )}
      {config && !config.rootExists && (
        <p role="alert" className="text-warning mb-3 rounded-lg border p-3 text-sm">
          仓库根目录不存在或不可读：
          <span className="font-mono text-xs">{config.root}</span>。更换仓库后可重新读取清单。
        </p>
      )}
      {repositoryIssues.length > 0 && (
        <details className="text-warning mb-3 rounded-lg border px-3 py-2 text-sm">
          <summary className="cursor-pointer">仓库级问题 {repositoryIssues.length} 条</summary>
          <ul className="mt-2 space-y-1 text-xs">
            {repositoryIssues.map((issue) => (
              <li key={`${issue.code}:${issue.message}`} className="break-words">
                <span className="text-muted-foreground mr-2 font-mono">{issue.code}</span>
                {issue.message}
              </li>
            ))}
          </ul>
        </details>
      )}
      <Card className="mb-3">
        <CardContent className="flex flex-wrap items-center gap-x-8 gap-y-2 px-3 py-2">
          <Metric label="技能总数" value={data?.counts.total ?? 0} />
          <Metric label="自研" value={data?.counts.own ?? 0} />
          <Metric label="第三方" value={data?.counts.vendor ?? 0} />
          <Metric label="本地" value={data?.counts.local ?? 0} />
          <Metric label="校验错误" value={data?.counts.issues ?? 0} tone="warning" />
          {(data?.counts.warnings ?? 0) > 0 && <Metric label="提示" value={data?.counts.warnings ?? 0} />}
          <Metric label="已分发" value={data?.counts.linked ?? 0} />
        </CardContent>
      </Card>

      {skills.length === 0 ? (
        <EmptyState
          icon={Puzzle}
          title="仓库里没有技能"
          description="根目录下没有可读取的技能目录，或技能缺少 SKILL.md。"
          action={
            <Button variant="outline" size="sm" disabled={rootBusy} onClick={() => void changeRoot()}>
              更换仓库
            </Button>
          }
        />
      ) : (
        <>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <ToggleGroup
              type="single"
              value={view}
              onValueChange={(value) => {
                if (value) setView(value as SkillView);
              }}
              variant="outline"
              size="sm"
              aria-label="视图"
              className="shrink-0"
            >
              <ToggleGroupItem value="skills">技能</ToggleGroupItem>
              <ToggleGroupItem value="upstreams">上游</ToggleGroupItem>
            </ToggleGroup>
            <div className="relative min-w-52 flex-1">
              <Search className="text-muted-foreground pointer-events-none absolute top-2.5 left-3 size-4" />
              <Input
                aria-label="搜索技能"
                placeholder="名称或描述"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="pl-9"
              />
            </div>
            {view === "upstreams" && (
              <Button variant="outline" size="sm" disabled={!native || checking} onClick={() => void checkUpdates()}>
                <RefreshCw className={cn("size-4", checking && "animate-spin")} />
                检查更新
              </Button>
            )}
            {view === "skills" && (
              <>
                <Select value={classFilter} onValueChange={(value) => setClassFilter(value as ClassFilter)}>
                  <SelectTrigger className="w-[8.5rem]" aria-label="按档位筛选">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部档位</SelectItem>
                    <SelectItem value="own">自研</SelectItem>
                    <SelectItem value="vendor">第三方</SelectItem>
                    <SelectItem value="local">本地</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={statusFilter} onValueChange={(value) => setStatusFilter(value as StatusFilter)}>
                  <SelectTrigger className="w-[9.5rem]" aria-label="按状态筛选">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部状态</SelectItem>
                    <SelectItem value="issues">有校验问题</SelectItem>
                    <SelectItem value="unlinked">未分发</SelectItem>
                  </SelectContent>
                </Select>
              </>
            )}
            <div className="ml-auto flex min-w-0 flex-wrap items-center gap-2">
              <span className="text-muted-foreground shrink-0 text-xs">仓库</span>
              {config ? (
                <MonospacePath value={config.root} mode="truncate" className="max-w-[20rem]" />
              ) : (
                <span className="text-muted-foreground text-xs">未设置</span>
              )}
              <Button variant="outline" size="sm" disabled={rootBusy} onClick={() => void changeRoot()}>
                <FolderOpen className="size-4" />
                更换仓库
              </Button>
            </div>
          </div>
          {view === "skills" ? (
            <SkillTable skills={filtered} targets={targets} onSelect={setSelected} />
          ) : (
            <UpstreamTable groups={upstreamGroups} updateReport={updateReport} />
          )}
          <p role="status" className="text-muted-foreground mt-2 text-xs">
            {view === "skills"
              ? `显示 ${filtered.length} / ${skills.length} 个技能`
              : updateReport && !updateReport.problem
                ? `显示 ${upstreamGroups.length} 个来源 · 可更新 ${updateReport.counts.reduce((sum, item) => sum + item.updateAvailable, 0)} · 一致 ${updateReport.counts.reduce((sum, item) => sum + item.upToDate, 0)} · 未记录 ${updateReport.counts.reduce((sum, item) => sum + item.unknown, 0)} · 无法访问 ${updateReport.counts.reduce((sum, item) => sum + item.unreachable, 0)}`
                : `显示 ${upstreamGroups.length} 个来源 · ${searched.length} 个技能`}
          </p>
        </>
      )}

      <SkillDetailSheet
        skill={activeSkill}
        issues={activeSkill ? (issuesBySkill.get(activeSkill.name) ?? []) : []}
        targets={targets}
        onClose={() => setSelected(null)}
        onDistribute={(name) => {
          const skill = skills.find((item) => item.name === name);
          const pending = skill ? skill.links.filter((link) => link.state !== "linked").map((link) => link.target) : [];
          // 先关抽屉再开对话框，避免两层遮罩叠在一起。
          setSelected(null);
          requestAnimationFrame(() => setDistributeScope({ names: [name], targets: pending }));
        }}
        onUnlink={(skill) => void unlinkSkill(skill)}
        onRecordBaseline={(skill) => void recordBaseline(skill)}
      />

      {distributeScope && (
        <DistributeDialog
          open
          onOpenChange={(open) => {
            if (!open) setDistributeScope(null);
          }}
          targets={targets}
          names={distributeScope.names}
          initialTargets={distributeScope.targets}
          allSkillNames={skills.map((skill) => skill.name)}
          onCompleted={() => {
            void client.invalidateQueries({ queryKey: skillRegistryQuery.snapshot });
          }}
        />
      )}

      {pruneOpen && (
        <PruneDialog
          open
          onOpenChange={(open) => {
            if (!open) setPruneOpen(false);
          }}
          targets={targets}
          onCompleted={() => {
            void client.invalidateQueries({ queryKey: skillRegistryQuery.snapshot });
          }}
        />
      )}

      {importOpen && (
        <ImportDialog
          open
          onOpenChange={(open) => {
            if (!open) setImportOpen(false);
          }}
          onCompleted={() => {
            void client.invalidateQueries({ queryKey: skillRegistryQuery.snapshot });
          }}
        />
      )}

      {importPathOpen && (
        <ImportPathDialog
          open
          onOpenChange={(open) => {
            if (!open) setImportPathOpen(false);
          }}
          onCompleted={() => {
            void client.invalidateQueries({ queryKey: skillRegistryQuery.snapshot });
          }}
        />
      )}

      {addUpstreamOpen && (
        <AddUpstreamDialog
          open
          onOpenChange={(open) => {
            if (!open) setAddUpstreamOpen(false);
          }}
          onCompleted={() => {
            void client.invalidateQueries({ queryKey: skillRegistryQuery.snapshot });
          }}
        />
      )}

      {exportOpen && (
        <ExportDialog
          open
          onOpenChange={(open) => {
            if (!open) setExportOpen(false);
          }}
          skills={skills}
        />
      )}
    </PageShell>
  );
}

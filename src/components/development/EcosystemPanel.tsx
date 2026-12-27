import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChevronUp } from "@/components/ui/fluent-icons";
import { MonospacePath } from "@/components/ui/path-display";
import { EvidenceMark, HealthMark } from "@/components/development/WorkbenchStatus";
import { WorkbenchListRow } from "@/components/development/WorkbenchListRow";
import { VersionList, VersionPlanDialog } from "@/components/development/VersionList";
import { useToolVersions } from "@/components/development/useToolVersions";
import {
  componentChips,
  envVarsOf,
  managerFor,
  sourceForTool,
  toolRole,
  versionFromText,
  type DetailTab,
} from "@/components/development/workbench-model";
import { OPERATION_STATES, relativeTime, toolPath, toolVersion } from "@/lib/development-workbench";
import type {
  WorkbenchFact,
  WorkbenchIssue,
  WorkbenchOperation,
  WorkbenchSource_Serialize as WorkbenchSource,
  WorkbenchTool,
} from "@/lib/generated/specta-bindings";
import type { ReactNode } from "react";

/** 面板标题里的归属说明：谁管这个工具。 */
function ownershipLabel(tool: WorkbenchTool, tools: WorkbenchTool[]): string {
  const role = toolRole(tool.id);
  if (role === "runtime") {
    const manager = managerFor(tool, tools);
    return manager ? `${manager.label} 管理` : "由安装它的来源维护";
  }
  if (role === "manager") return "WinGet 安装";
  if (role === "single") return "WinGet 单版本";
  if (role === "system") return "Windows 提供";
  return "随宿主提供";
}

function summaryOf(tool: WorkbenchTool, tools: WorkbenchTool[]): string {
  const parts: string[] = [ownershipLabel(tool, tools)];
  const version = versionFromText(toolVersion(tool));
  if (version) parts.push(version);
  for (const chip of componentChips(tool, tools)) {
    if (chip.version) parts.push(`${chip.label} ${chip.version}`);
  }
  return parts.join(" · ");
}

function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-2 border-b py-1.5 text-sm last:border-b-0">
      <span className="text-muted-foreground w-20 shrink-0 pt-0.5 text-xs">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** 生态面板：左侧当前信息，右侧已安装版本列表；收起时只留一行摘要。 */
export function EcosystemPanel({
  tool,
  tools,
  sources,
  facts,
  issue,
  last,
  running,
  expanded,
  collapsible = true,
  onToggle,
  onOpenTool,
  onOpenSource,
  onOpenEnv,
}: {
  tool: WorkbenchTool;
  tools: WorkbenchTool[];
  sources: WorkbenchSource[];
  facts: WorkbenchFact[];
  issue: WorkbenchIssue | undefined;
  last: WorkbenchOperation | undefined;
  running: boolean;
  expanded: boolean;
  collapsible?: boolean;
  onToggle: () => void;
  onOpenTool: (id: string, tab?: DetailTab) => void;
  onOpenSource: (id: string) => void;
  onOpenEnv: () => void;
}) {
  if (!expanded && collapsible) {
    return (
      <section className="rounded-md border" aria-label={`${tool.label} 生态面板`}>
        <WorkbenchListRow
          inline
          className="border-t-0 px-3 py-2 first:border-t-0"
          title={<span className="font-semibold">{tool.label}</span>}
          description={summaryOf(tool, tools)}
          descriptionClassName="font-sans text-xs"
          meta={issue ? <HealthMark health="issue" /> : undefined}
          actions={
            <Button size="sm" variant="outline" onClick={onToggle}>
              展开
            </Button>
          }
        />
      </section>
    );
  }
  return (
    <ExpandedPanel
      tool={tool}
      tools={tools}
      sources={sources}
      facts={facts}
      issue={issue}
      last={last}
      running={running}
      collapsible={collapsible}
      onToggle={onToggle}
      onOpenTool={onOpenTool}
      onOpenSource={onOpenSource}
      onOpenEnv={onOpenEnv}
    />
  );
}

function ExpandedPanel({
  tool,
  tools,
  sources,
  facts,
  issue,
  last,
  running,
  collapsible,
  onToggle,
  onOpenTool,
  onOpenSource,
  onOpenEnv,
}: {
  tool: WorkbenchTool;
  tools: WorkbenchTool[];
  sources: WorkbenchSource[];
  facts: WorkbenchFact[];
  issue: WorkbenchIssue | undefined;
  last: WorkbenchOperation | undefined;
  running: boolean;
  collapsible: boolean;
  onToggle: () => void;
  onOpenTool: (id: string, tab?: DetailTab) => void;
  onOpenSource: (id: string) => void;
  onOpenEnv: () => void;
}) {
  const versions = useToolVersions({ tool, tools, facts, running });
  const role = toolRole(tool.id);
  const manager = versions.manager;
  const path = toolPath(tool);
  const source = sourceForTool(tool, sources);
  const chips = componentChips(tool, tools);
  const envVars = source ? envVarsOf([source]) : [];
  const busy = versions.busy || running;
  const singleAction = role === "manager" || role === "single";
  const upgradeDisabled =
    busy ||
    !versions.managerReady ||
    (versions.missing ? false : !versions.wingetVerified || versions.installation.isFetching);
  return (
    <section className="bg-card space-y-3 rounded-lg border p-4" aria-label={`${tool.label} 生态面板`}>
      <header className="border-border flex flex-wrap items-center gap-2 border-b pb-2.5">
        <h2 className="text-[15px] font-semibold">{tool.label}</h2>
        <Badge variant="secondary" className="font-normal">
          {ownershipLabel(tool, tools)}
        </Badge>
        {issue && <HealthMark health="issue" />}
        <div className="ms-auto flex items-center gap-1.5">
          <Button size="sm" variant="ghost" onClick={() => onOpenTool(tool.id, "overview")}>
            详情
          </Button>
          {collapsible ? (
            <Button size="icon" variant="ghost" aria-label={`收起 ${tool.label}`} onClick={onToggle}>
              <ChevronUp />
            </Button>
          ) : null}
        </div>
      </header>
      <div className="grid gap-4 @min-[56rem]/page:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div>
          <InfoRow label="当前">
            <span className="font-mono text-base leading-6 tabular-nums">{toolVersion(tool) ?? "—"}</span>
            {last && (
              <span className="text-muted-foreground block text-[11px]">
                {relativeTime(last.finishedAtMs ?? last.startedAtMs)} · {OPERATION_STATES[last.state] ?? last.state}
              </span>
            )}
          </InfoRow>
          <InfoRow label="管理器">
            {role === "runtime" ? (
              manager ? (
                <span className="flex flex-wrap items-center gap-1.5">
                  <span>
                    {manager.label}{" "}
                    <span className="font-mono tabular-nums">{versionFromText(toolVersion(manager)) ?? ""}</span>
                  </span>
                  <Badge variant="outline" className="font-normal">
                    WinGet
                  </Badge>
                </span>
              ) : (
                <span className="text-muted-foreground">本机安装，没有受支持的管理器</span>
              )
            ) : (
              <span className="flex flex-wrap items-center gap-1.5">
                <span>{role === "system" ? "Windows 应用安装程序" : "WinGet"}</span>
                {role === "single" && (
                  <Badge variant="outline" className="font-normal">
                    单版本
                  </Badge>
                )}
              </span>
            )}
          </InfoRow>
          <InfoRow label="路径">
            {path ? <MonospacePath value={path} /> : <span className="text-muted-foreground">当前 PATH 没有入口</span>}
          </InfoRow>
          {chips.length > 0 && (
            <InfoRow label="随版本">
              <span className="flex flex-wrap gap-1">
                {chips.map((chip) => (
                  <Badge key={chip.id} variant="secondary" className="font-mono text-[11px] font-normal">
                    {chip.label}
                    {chip.version ? ` ${chip.version}` : ""}
                  </Badge>
                ))}
              </span>
            </InfoRow>
          )}
          {source && (
            <InfoRow label="软件源">
              <span className="flex flex-wrap items-center gap-1.5">
                <MonospacePath value={source.value ?? "地址待确认"} mode="truncate" className="flex-1" />
                <EvidenceMark status={source.status} />
                <Button size="sm" variant="ghost" onClick={() => onOpenSource(source.id)}>
                  修改
                </Button>
              </span>
            </InfoRow>
          )}
          {envVars.length > 0 && (
            <InfoRow label="环境变量">
              <span className="flex flex-wrap items-center gap-1.5">
                <span className="min-w-0 font-mono text-xs break-all">
                  {envVars.map((item) => item.name).join(" · ")}
                </span>
                <Button size="sm" variant="ghost" onClick={onOpenEnv}>
                  管理
                </Button>
              </span>
            </InfoRow>
          )}
        </div>
        <div className="flex min-h-0 flex-col gap-2">
          <VersionList
            current={versions.rows.current}
            installed={versions.rows.installed}
            emptyKind={tool.status === "missing" ? "missing" : "empty"}
            actionsFor={(row) =>
              versions.actionsFor(row).filter((action) => action !== "install" && action !== "upgrade")
            }
            disabled={busy}
            onAct={(operation, version) => void versions.act(operation, version)}
            footer={
              role === "runtime" && versions.provider ? (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => onOpenTool(tool.id, "versions")}>
                  安装新版本
                </Button>
              ) : singleAction && versions.provider ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={upgradeDisabled}
                  onClick={() => void versions.upgradeLatest()}
                >
                  {versions.missing ? "安装" : "升级"}
                </Button>
              ) : undefined
            }
          />
          {versions.error && (
            <p role="alert" className="text-destructive text-xs">
              {versions.error}
            </p>
          )}
          {versions.installation.isError && (
            <p role="alert" className="text-destructive text-xs">
              {String(versions.installation.error)}
            </p>
          )}
        </div>
      </div>
      {issue && (
        <div
          className="border-warning/50 bg-warning-surface/20 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border-s-2 py-2 ps-3 text-sm"
          role="group"
          aria-label={`${tool.label} 需要处理`}
        >
          <div className="min-w-0 flex-1">
            <p className="font-medium">{issue.title}</p>
            <p className="text-muted-foreground text-xs break-all">{issue.action}</p>
          </div>
          {/PATH/i.test(issue.title) && (
            <Button size="sm" variant="outline" onClick={onOpenEnv}>
              打开环境变量
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => onOpenTool(tool.id, "evidence")}>
            检测证据
          </Button>
        </div>
      )}
      <VersionPlanDialog
        tool={tool}
        plan={versions.plan}
        pending={versions.pending}
        busy={busy}
        onCancel={versions.dismiss}
        onConfirm={() => void versions.run()}
      />
    </section>
  );
}

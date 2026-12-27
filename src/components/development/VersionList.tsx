import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { Input } from "@/components/ui/input";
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
import { WorkbenchListRow } from "@/components/development/WorkbenchListRow";
import { EmptyState } from "@/components/layout/EmptyState";
import { SearchArt } from "@/components/layout/state-art";
import { filterVersionRows } from "@/components/development/workbench-model";
import { OPERATION_LABELS } from "@/lib/development-workbench";
import type { ManagedVersion } from "@/lib/development-versions";
import { STATE_COPY } from "@/lib/state-copy";
import type { WorkbenchPlan, WorkbenchTool } from "@/lib/generated/specta-bindings";

/** 行内动作直接用动词加目标，避免“先选版本、再找按钮”。 */
export const ACTION_VERB: Record<string, string> = {
  install: "安装",
  upgrade: "升级",
  use: "切换到",
  uninstall: "移除",
};

function VersionRow({
  row,
  actions,
  disabled,
  disabledReason,
  onAct,
}: {
  row: ManagedVersion;
  actions: string[];
  disabled: boolean;
  disabledReason?: string;
  onAct: (operation: string) => void;
}) {
  const status = row.statusLabel ?? (row.installed ? "已安装" : "可用");
  // 当前使用的那一行不再给「切换」；移除仍保留，管理器允许直接卸载当前版本。
  const visibleActions = row.active ? actions.filter((action) => action !== "use") : actions;
  return (
    <WorkbenchListRow
      inline
      className={row.active ? "bg-primary/5 shadow-[inset_3px_0_0_var(--color-primary)]" : undefined}
      title={<span className="font-mono text-sm tabular-nums">{row.version}</span>}
      meta={
        <span className="text-muted-foreground flex items-center gap-2 text-xs">
          {row.active && (
            <Badge variant="success" size="sm" className="whitespace-nowrap">
              当前使用
            </Badge>
          )}
          {row.default && (
            <Badge variant="secondary" size="sm" className="whitespace-nowrap">
              默认
            </Badge>
          )}
          <span className="truncate">{status}</span>
        </span>
      }
      actions={visibleActions.map((action) => (
        <Button
          key={action}
          size="sm"
          variant={action === "install" || action === "use" ? "secondary" : "outline"}
          disabled={disabled}
          title={disabled ? disabledReason : undefined}
          onClick={() => onAct(action)}
        >
          {ACTION_VERB[action] ?? OPERATION_LABELS[action]} {row.version}
        </Button>
      ))}
    />
  );
}

/** 版本列表：支持筛选；开启 onInstallManual 时，输入列表外版本号可直接指定安装。 */
export function VersionList({
  current,
  installed,
  emptyKind = "empty",
  actionsFor,
  disabled = false,
  disabledReason,
  onAct,
  onInstallManual,
  headerActions,
  footer,
  title = "已安装",
  ariaLabel = title,
}: {
  current: ManagedVersion[];
  installed: ManagedVersion[];
  emptyKind?: "empty" | "missing" | "unconfigured" | "no-results";
  actionsFor: (row: ManagedVersion) => string[];
  disabled?: boolean;
  disabledReason?: string;
  onAct: (operation: string, version: string) => void;
  onInstallManual?: (version: string) => void;
  headerActions?: ReactNode;
  footer?: ReactNode;
  title?: string;
  ariaLabel?: string;
}) {
  const [query, setQuery] = useState("");
  const pinned = filterVersionRows(current, query);
  const rest = filterVersionRows(installed, query);
  const visible = pinned.length + rest.length;
  const trimmed = query.trim();
  const hasExact =
    trimmed.length > 0 &&
    [...current, ...installed].some((row) => row.version.toLocaleLowerCase() === trimmed.toLocaleLowerCase());
  const copy = STATE_COPY[emptyKind];
  return (
    <div className="flex min-h-0 flex-col gap-1.5" role="region" aria-label={ariaLabel}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground text-xs font-semibold tabular-nums">
          {title} · {current.length + installed.length}
        </span>
        <div className="grow" />
        {headerActions}
        <Input
          className="h-8 max-w-44"
          aria-label="筛选版本"
          placeholder={onInstallManual ? "筛选或输入版本号" : "筛选版本"}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <div className="max-h-72 min-h-24 overflow-auto rounded-md border">
        {onInstallManual && trimmed && !hasExact ? (
          <WorkbenchListRow
            inline
            className="bg-selected/25"
            title={<span className="font-mono text-sm">{trimmed}</span>}
            meta={<span className="text-muted-foreground text-xs">手动指定版本</span>}
            actions={
              <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onInstallManual(trimmed)}>
                安装 {trimmed}
              </Button>
            }
          />
        ) : null}
        {visible === 0 && !(onInstallManual && trimmed && !hasExact) && (
          <EmptyState
            className="border-0 bg-transparent px-3 py-6"
            illustration={trimmed ? <SearchArt className="w-[120px]" /> : undefined}
            title={trimmed ? STATE_COPY["no-results"].title : copy.title}
            description={copy.description}
            quote={copy.quote}
            quoteBy={copy.quoteBy}
            action={
              trimmed ? (
                <Button type="button" size="sm" variant="outline" onClick={() => setQuery("")}>
                  {STATE_COPY["no-results"].action}
                </Button>
              ) : undefined
            }
          />
        )}
        {pinned.map((row) => (
          <VersionRow
            key={row.version}
            row={row}
            actions={actionsFor(row)}
            disabled={disabled}
            disabledReason={disabledReason}
            onAct={(operation) => onAct(operation, row.version)}
          />
        ))}
        {rest.map((row) => (
          <VersionRow
            key={row.version}
            row={row}
            actions={actionsFor(row)}
            disabled={disabled}
            disabledReason={disabledReason}
            onAct={(operation) => onAct(operation, row.version)}
          />
        ))}
      </div>
      {footer && <div className="flex flex-wrap items-center gap-2">{footer}</div>}
    </div>
  );
}

/** 预览与确认：面板和详情共用一个对话框，执行只接受这次核对的令牌。 */
export function VersionPlanDialog({
  tool,
  plan,
  pending,
  busy,
  onCancel,
  onConfirm,
}: {
  tool: WorkbenchTool;
  plan: WorkbenchPlan | null;
  pending: { operation: string; version: string } | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={!!plan} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent size="wide">
        <DialogHeader>
          <DialogTitle>
            {pending
              ? `${ACTION_VERB[pending.operation] ?? OPERATION_LABELS[pending.operation]} ${pending.version}`
              : "变更"}{" "}
            · {tool.label}
          </DialogTitle>
          <DialogDescription>确认后立即执行；计划五分钟内有效，执行只接受这次核对的令牌。</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {plan && (
            <>
              <p className="text-sm">
                目标：<span className="font-mono">{plan.request.version || "所选作用域内的已安装包"}</span>
              </p>
              <p className="text-muted-foreground text-xs break-all">工作目录：{plan.directory}</p>
              <pre className="bg-muted max-h-40 overflow-auto rounded-md p-3 font-mono text-xs break-all whitespace-pre-wrap">
                {plan.program}
                {"\n"}
                {plan.args.join(" ")}
              </pre>
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {plan.impact.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <details className="rounded-md border p-3">
                <summary className="cursor-pointer text-sm">安装记录</summary>
                <pre className="mt-3 font-mono text-xs break-all whitespace-pre-wrap">
                  {plan.evidence || "管理器未返回内容。"}
                </pre>
              </details>
            </>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onCancel}>
            取消
          </Button>
          <Button disabled={busy} onClick={onConfirm}>
            {busy && <Spinner size="sm" />}确认执行
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

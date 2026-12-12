import { useEffect, useState } from "react";
import { ArrowUpRight, Timer, Waypoints } from "@/components/ui/fluent-icons";
import { Spinner } from "@/components/ui/spinner";
import { STATE_META, SOURCE_LABEL } from "@/components/dsh-plugins/PluginTable";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getDshPluginVersions } from "@/lib/dsh-plugins-api";
import type { PluginRow, PluginVersion, RuntimeProcess } from "@/types/dsh-plugins";

const LATEST = "__latest__";

interface PluginDetailProps {
  plugin: PluginRow;
  processes: RuntimeProcess[];
  /** 用户选定的目标版本；未选时为 undefined，装 registry 最新版。 */
  target: string | undefined;
  onTarget: (version: string | undefined) => void;
  minReleaseAgeHours: number;
  profile: string;
}

function ageLabel(hours: number): string {
  if (!Number.isFinite(hours) || hours <= 0) return "未知";
  if (hours < 48) return hours.toFixed(1) + " 小时";
  return Math.floor(hours / 24) + " 天";
}

/** 单个插件的详情：版本、来源、发布时间，以及正在占用它的进程。 */
export function PluginDetail({ plugin, processes, target, onTarget, minReleaseAgeHours, profile }: PluginDetailProps) {
  const [versions, setVersions] = useState<PluginVersion[] | null>(null);
  // 未返回之前是 null，用作加载态，避免在 effect 里同步 setState。
  const loading = versions === null;
  const selectable = plugin.source !== "git" && plugin.source !== "local";

  // 只在打开详情时拉版本表，页面加载不碰。
  useEffect(() => {
    if (!selectable) return;
    let cancelled = false;
    getDshPluginVersions(plugin.name, plugin.installed, minReleaseAgeHours, profile)
      .then((list) => {
        if (!cancelled) setVersions(list);
      })
      .catch(() => {
        if (!cancelled) setVersions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [plugin.name, plugin.installed, minReleaseAgeHours, profile, selectable]);

  return (
    <div className="space-y-4 text-sm">
      <div className="space-y-1">
        <p className="font-mono text-[13px] break-all">{plugin.name}</p>
        <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
          <ArrowUpRight className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="font-mono tabular-nums">
            {plugin.installed || "未安装"} → {plugin.latest || "—"}
          </span>
        </p>
      </div>

      <dl className="grid grid-cols-[5.5rem_1fr] gap-y-2 text-xs">
        <dt className="text-muted-foreground">状态</dt>
        <dd>{STATE_META[plugin.state].label}</dd>
        <dt className="text-muted-foreground">来源</dt>
        <dd>{SOURCE_LABEL[plugin.source] ?? plugin.source}</dd>
        <dt className="text-muted-foreground">声明</dt>
        <dd className="font-mono break-all">{plugin.versionSpec || "—"}</dd>
        <dt className="text-muted-foreground">发布时间</dt>
        <dd className="flex items-center gap-1.5">
          <Timer className="size-3.5 shrink-0" aria-hidden="true" />
          {plugin.publishedAt ? ageLabel(plugin.isolationHours) + "前" : "—"}
        </dd>
      </dl>

      {plugin.note ? <p className="text-muted-foreground text-xs">{plugin.note}</p> : null}

      {selectable ? (
        <div className="space-y-1.5">
          <p className="text-xs font-medium">目标版本</p>
          <Select
            value={target ?? LATEST}
            onValueChange={(value) => onTarget(value === LATEST ? undefined : value)}
            disabled={loading || !versions || versions.length === 0}
          >
            <SelectTrigger aria-label="选择目标版本">
              <SelectValue placeholder={loading ? "正在读取版本…" : "选择版本"} />
            </SelectTrigger>
            <SelectContent className="max-h-72">
              <SelectItem value={LATEST}>registry 最新版（{plugin.latest || "—"}）</SelectItem>
              {(versions ?? []).map((item) => (
                <SelectItem key={item.version} value={item.version} disabled={item.installed}>
                  {item.version}
                  {item.installed ? " · 当前" : ""}
                  {item.latest && !item.installed ? " · 最新" : ""}
                  {item.cooling ? " · 冷却期内" : ""}
                  {item.prerelease ? " · 预发布" : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {loading ? (
            <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
              <Spinner size="xs" decorative />
              正在读取可选版本
            </p>
          ) : versions && versions.length === 0 ? (
            <p className="text-muted-foreground text-xs">读不到版本列表，将安装 registry 最新版。</p>
          ) : null}
          {target ? (
            <p className="text-muted-foreground text-xs">
              预演与安装都会使用 {target}；冷却期内的版本 pnpm 仍可能拒绝安装。
            </p>
          ) : null}
        </div>
      ) : null}

      {processes.length > 0 ? (
        <div className="space-y-1.5">
          <p className="flex items-center gap-1.5 text-xs font-medium">
            <Waypoints className="size-3.5" aria-hidden="true" />
            运行中的进程
          </p>
          {processes.map((process) => (
            <p key={process.name} className="text-muted-foreground font-mono text-xs tabular-nums">
              pid {process.pid || "未运行"} · 端口 {process.port || "—"}
              {process.selfRestart ? " · 安装后自动重启" : ""}
            </p>
          ))}
        </div>
      ) : null}
    </div>
  );
}

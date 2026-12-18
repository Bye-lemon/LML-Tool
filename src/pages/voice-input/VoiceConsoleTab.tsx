import { useState } from "react";
import { Link } from "react-router-dom";
import { AudioLines, Copy, RefreshCw, ShieldCheck, Square } from "@/components/ui/fluent-icons";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/layout/EmptyState";
import { SettingsRow } from "@/components/settings/SettingsRow";
import { HelpTooltip } from "@/components/ui/tooltip";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ROUTES } from "@/lib/routes";
import type { VoiceSettings, VoiceStatus } from "@/lib/voice-input";
import { messageOf, phases, scenes } from "./voice-model";

export interface VoiceConsoleTabProps {
  settings: VoiceSettings;
  status?: VoiceStatus;
  statusError: unknown;
  providerReady: boolean;
  providerModel: string;
  providerProblem: string | null;
  checking: boolean;
  providerError: unknown;
  refreshProvider: () => void;
  savePending: boolean;
  dirty: boolean;
  onSetEnabled: (value: boolean) => void;
  onSaveNow: () => void;
  onCancel: () => void;
  cancelPending: boolean;
  cancelError: unknown;
  saveBlockError: string;
}

const POSITION_HINT =
  "位置保护只在本机进行；开启智能整理时，局部文本会发送给 DeepSeek；无法读取位置的控件只检查窗口与焦点，不会自动检测同框光标移动。";

function LevelMeter({ level }: { level: number }) {
  const value = Math.min(1, Math.max(0, level));
  return (
    <div
      role="meter"
      aria-label="录音电平"
      aria-valuemin={0}
      aria-valuemax={1}
      aria-valuenow={value}
      className="flex h-6 items-end gap-1"
    >
      {Array.from({ length: 4 }, (_, index) => (
        <span
          key={index}
          aria-hidden="true"
          className="bg-primary w-1 rounded-full motion-safe:transition-[height] motion-reduce:transition-none"
          style={{ height: Math.max(3, Math.round(value * (12 + index * 4))) }}
        />
      ))}
    </div>
  );
}

function positionStatus(status?: VoiceStatus): string {
  const parts: string[] = [];
  if (status?.context_available) parts.push("已读取附近文本");
  if (status?.position_guard) parts.push("已保护光标、选区和附近文字");
  else if (status?.executable) parts.push("仅焦点检查");
  else parts.push("未检查");
  return parts.join("；");
}

export function VoiceConsoleTab({
  settings,
  status,
  statusError,
  providerReady,
  providerModel,
  providerProblem,
  checking,
  providerError,
  refreshProvider,
  savePending,
  dirty,
  onSetEnabled,
  onSaveNow,
  onCancel,
  cancelPending,
  cancelError,
  saveBlockError,
}: VoiceConsoleTabProps) {
  const [copyFeedback, setCopyFeedback] = useState("");
  const [copyError, setCopyError] = useState("");
  const phase = status?.phase ?? "idle";
  const active = ["recording", "recognizing", "polishing"].includes(phase);
  const processing = phase === "recognizing" || phase === "polishing";
  const audioLevel =
    phase === "recording" && typeof status?.audio_level === "number" && Number.isFinite(status.audio_level)
      ? status.audio_level
      : null;
  const phaseText = settings.enabled ? (phases[phase] ?? "等待输入") : "智能输入法未启用";
  const micState = !status
    ? "检查中"
    : phase === "preparing"
      ? "准备中"
      : status.recorder_ready === false
        ? "未就绪"
        : "就绪";
  const positionLabel = status?.position_guard ? "已保护" : status?.executable ? "仅焦点检查" : "未检查";
  const resultText = status?.text ?? "";
  const showRaw = Boolean(status?.raw_text && status.raw_text !== status.text);
  const copyResult = async () => {
    if (!resultText) return;
    setCopyFeedback("");
    setCopyError("");
    try {
      await navigator.clipboard.writeText(resultText);
      setCopyFeedback("已复制到剪贴板");
    } catch {
      setCopyError("复制失败，请选中文字复制。");
    }
  };
  const deliveryText =
    status?.delivery_state === "sent"
      ? "已发送到原位置，请核对目标"
      : status?.delivery_state === "copied"
        ? "已复制到剪贴板，尚未写入"
        : "未写入，可复制后手动粘贴";
  const shortcutTitle =
    phase === "recording"
      ? "松开左 Alt 结束录音"
      : processing
        ? "正在处理本次录音 · Esc 取消"
        : status?.recorder_ready === false
          ? "麦克风正在准备"
          : "按住左 Alt 说话";
  const shortcutHint =
    phase === "recording"
      ? "松开后转写并写入 · Esc 取消"
      : processing
        ? ""
        : status?.recorder_ready === false
          ? "准备完成后即可按住左 Alt 说话"
          : "松开后转写并写入 · Esc 取消";

  return (
    <div className="responsive-panels items-start">
      <div className="min-w-0 space-y-4">
        <Card as="section" className="min-w-0 p-4" aria-label="听写控制台">
          <div className="flex items-start justify-between gap-4">
            <div className="flex min-w-0 items-center gap-3">
              <span className="bg-primary/10 text-primary flex size-11 shrink-0 items-center justify-center rounded-xl">
                <AudioLines className="size-6" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h2 className="text-base leading-6 font-semibold">{phaseText}</h2>
                {status?.executable ? (
                  <p className="text-muted-foreground mt-0.5 text-sm break-words">
                    {status.executable} · {scenes[status.scene] ?? "普通文本"}
                    {status.matched_rule ? " · 应用规则" : " · 默认规则"}
                  </p>
                ) : null}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              {audioLevel !== null ? <LevelMeter level={audioLevel} /> : null}
              {active ? (
                <Button type="button" variant="outline" size="sm" disabled={cancelPending} onClick={onCancel}>
                  <Square className="size-3" aria-hidden="true" />
                  取消当前输入
                </Button>
              ) : null}
            </div>
          </div>

          <div className="mt-4 border-t pt-4">
            <SettingsRow title="启用" htmlFor="smart-input-enabled">
              <Switch
                id="smart-input-enabled"
                checked={settings.enabled}
                disabled={savePending}
                onCheckedChange={onSetEnabled}
              />
            </SettingsRow>
          </div>

          {settings.enabled ? (
            <div className="mt-4 flex items-center gap-3 border-t pt-4">
              <kbd className="bg-control flex h-11 min-w-16 items-center justify-center rounded-lg border px-3 font-mono text-sm shadow-xs">
                Alt
              </kbd>
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-medium">{shortcutTitle}</p>
                {shortcutHint ? <p className="text-muted-foreground mt-0.5">{shortcutHint}</p> : null}
              </div>
            </div>
          ) : null}

          {status?.context_available || status?.position_guard || status?.executable ? (
            <p className="text-muted-foreground mt-3 flex items-start gap-2 text-[13px]">
              <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span>
                {positionStatus(status)}
                <HelpTooltip label="位置保护说明">{POSITION_HINT}</HelpTooltip>
              </span>
            </p>
          ) : null}

          {statusError ? (
            <p role="alert" className="text-destructive mt-4 rounded-md border border-current/20 p-3 text-sm">
              {messageOf(statusError)}
            </p>
          ) : null}
          {cancelError ? (
            <p role="alert" className="text-destructive mt-4 rounded-md border border-current/20 p-3 text-sm">
              {messageOf(cancelError)}
            </p>
          ) : null}
          {saveBlockError ? (
            <p role="alert" className="text-destructive mt-4 rounded-md border border-current/20 p-3 text-sm">
              {saveBlockError}
            </p>
          ) : null}
          {status?.error ? (
            <p role="alert" className="text-destructive mt-4 rounded-md border border-current/20 p-3 text-sm">
              {status.error}
            </p>
          ) : null}
          {status?.notice && !status.error ? (
            <p role="status" className="text-muted-foreground mt-3 text-[13px]">
              {status.notice}
            </p>
          ) : null}
        </Card>

        <Card as="section" className="min-w-0 p-4" aria-label="最近结果">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">最近结果</h2>
            {resultText ? (
              <Button type="button" variant="outline" size="sm" onClick={() => void copyResult()}>
                <Copy className="size-3.5" aria-hidden="true" />
                复制
              </Button>
            ) : null}
          </div>
          {resultText ? (
            <>
              <label className="sr-only" htmlFor="smart-input-result">
                转写结果
              </label>
              <Textarea
                id="smart-input-result"
                value={resultText}
                readOnly
                rows={7}
                className="bg-background/60 max-h-80 resize-none text-base leading-relaxed"
              />
              <p className="text-muted-foreground mt-2 text-[13px]">{deliveryText}</p>
              {showRaw ? (
                <details className="mt-3 border-t pt-3">
                  <summary className="cursor-pointer text-sm">查看原始转写</summary>
                  <p className="text-muted-foreground mt-3 text-sm whitespace-pre-wrap">{status?.raw_text}</p>
                </details>
              ) : null}
            </>
          ) : (
            <EmptyState
              className="py-6"
              icon={AudioLines}
              title="还没有结果"
              description="按住左 Alt 说一句话，转写结果会显示在这里。"
            />
          )}
          {copyFeedback ? (
            <p role="status" className="text-primary mt-3 text-sm">
              {copyFeedback}
            </p>
          ) : null}
          {copyError ? (
            <p role="alert" className="text-destructive mt-3 text-sm">
              {copyError}
            </p>
          ) : null}
        </Card>
      </div>

      <Card as="section" className="min-w-0 p-4" aria-label="运行状态">
        <h2 className="text-sm font-semibold">运行状态</h2>
        <div className="mt-3 space-y-4">
          <div className="space-y-2 border-b pb-3">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-medium">DeepSeek 服务</h3>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="刷新 DeepSeek 服务状态"
                disabled={checking}
                onClick={refreshProvider}
              >
                <RefreshCw className={`size-4 ${checking ? "motion-safe:animate-spin" : ""}`} aria-hidden="true" />
              </Button>
            </div>
            <p role="status" className="flex items-center gap-2 text-sm">
              <span
                aria-hidden="true"
                className={`size-2 rounded-full ${providerReady ? "bg-primary" : "bg-muted-foreground"}`}
              />
              {checking
                ? "正在检查配置"
                : providerReady
                  ? `已配置${providerModel ? ` · ${providerModel}` : ""}`
                  : "尚未配置"}
            </p>
            {!providerReady && !checking && !providerError ? (
              <p className="text-muted-foreground text-[13px] leading-relaxed">
                {providerProblem ?? "请先配置 DeepSeek API，再保存启用设置。"}
              </p>
            ) : null}
            {providerError ? (
              <p role="alert" className="text-destructive text-[13px]">
                {messageOf(providerError)}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <Button asChild variant="outline" size="sm">
                <Link to={`${ROUTES.settingsSection("ai")}?tab=automation`}>打开模型服务设置</Link>
              </Button>
            </div>
          </div>

          <div className="space-y-2 border-b pb-3">
            <h3 className="text-sm font-medium">麦克风</h3>
            <p className="text-sm">
              {settings.microphone || "系统默认设备"}
              <span className="text-muted-foreground"> · {micState}</span>
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!settings.enabled || active || dirty || savePending || phase === "preparing"}
              onClick={onSaveNow}
            >
              <RefreshCw className="size-3.5" aria-hidden="true" />
              重新准备麦克风
            </Button>
          </div>

          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-medium">位置保护</h3>
              <HelpTooltip label="位置保护说明">{POSITION_HINT}</HelpTooltip>
            </div>
            <p className="text-sm">{positionLabel}</p>
          </div>
        </div>
      </Card>
    </div>
  );
}

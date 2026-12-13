import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AudioLines,
  Check,
  Copy,
  Mic,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Plus,
} from "@/components/ui/fluent-icons";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt, SearchArt, SlotArt } from "@/components/layout/state-art";
import { STATE_COPY } from "@/lib/state-copy";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { StaggerList } from "@/components/layout/motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { NativeSelect } from "@/components/ui/native-select";
import { HelpTooltip } from "@/components/ui/tooltip";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { minimaxStatus } from "@/lib/minimax";
import {
  cancelVoiceInput,
  getVoiceDevices,
  getVoiceStatus,
  loadVoiceSettings,
  saveVoiceSettings,
  type VoiceDevice,
  type VoiceSettings,
  type VoiceStatus,
} from "@/lib/voice-input";
import { Card } from "@/components/ui/card";

const scenes = { plain: "普通文本", chat: "聊天", document: "文档", code: "代码", terminal: "终端" };
const deliveries = {
  unicode: "直接输入",
  ctrl_v: "Ctrl+V 粘贴",
  shift_insert: "Shift+Insert 粘贴",
  ctrl_shift_v: "Ctrl+Shift+V 粘贴",
  copy_only: "仅复制",
};
const phases: Record<string, string> = {
  preparing: "正在准备麦克风",
  idle: "等待输入",
  recording: "正在聆听",
  recognizing: "MMX 正在转写",
  polishing: "MMX 正在整理",
  ready: "等待写入",
  failed: "需要处理",
};
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** 只比较用户可编辑字段；保存时固定写入的 provider 不参与脏判断。 */
export function isVoiceSettingsDirty(current: VoiceSettings, initial: VoiceSettings): boolean {
  return JSON.stringify(editableVoiceSettings(current)) !== JSON.stringify(editableVoiceSettings(initial));
}

function editableVoiceSettings(settings: VoiceSettings) {
  return {
    enabled: settings.enabled,
    microphone: settings.microphone ?? null,
    microphone_id: settings.microphone_id ?? null,
    language: settings.language ?? null,
    polish: settings.polish,
    read_context: settings.read_context,
    clipboard_delivery: settings.clipboard_delivery,
    vocabulary: settings.vocabulary ?? [],
    replacements: settings.replacements ?? [],
    app_rules: settings.app_rules ?? [],
  };
}

export default function VoiceInputPage() {
  const settings = useQuery({ queryKey: ["voice-settings"], queryFn: loadVoiceSettings, refetchOnWindowFocus: false });
  const devices = useQuery({ queryKey: ["voice-devices"], queryFn: getVoiceDevices, retry: false });
  const status = useQuery({ queryKey: ["voice-status"], queryFn: getVoiceStatus, refetchInterval: 500, retry: false });
  const account = useQuery({
    queryKey: ["minimax", "status"],
    queryFn: minimaxStatus,
    retry: false,
    staleTime: 60_000,
  });
  return (
    <PageShell>
      {settings.isPending && (
        <>
          <ToolPageHead title="智能输入法" />
          <Card role="status" className="text-muted-foreground p-4 text-sm motion-safe:animate-pulse">
            正在读取输入设置…
          </Card>
        </>
      )}
      {settings.error && (
        <>
          <ToolPageHead title="智能输入法" />
          <Card className="space-y-3 p-4">
            <p role="alert" className="text-destructive text-sm">
              {errorText(settings.error)}
            </p>
            <Button variant="outline" size="sm" onClick={() => void settings.refetch()}>
              重新读取
            </Button>
          </Card>
        </>
      )}
      {settings.data && (
        <InputWorkbench
          initial={settings.data}
          devices={devices.data ?? []}
          devicesError={devices.error}
          status={status.data}
          statusError={status.error}
          authenticated={account.data?.authenticated === true}
          checking={account.isFetching}
          accountError={account.error}
          refresh={() => void account.refetch()}
        />
      )}
    </PageShell>
  );
}

function InputWorkbench({
  initial,
  devices,
  devicesError,
  status,
  statusError,
  authenticated,
  checking,
  accountError,
  refresh,
}: {
  initial: VoiceSettings;
  devices: VoiceDevice[];
  devicesError: unknown;
  status?: VoiceStatus;
  statusError: unknown;
  authenticated: boolean;
  checking: boolean;
  accountError: unknown;
  refresh: () => void;
}) {
  const client = useQueryClient();
  const [settings, setSettings] = useState(initial);
  const [wordDraft, setWordDraft] = useState("");
  const [wordError, setWordError] = useState("");
  const [replaceFrom, setReplaceFrom] = useState("");
  const [replaceTo, setReplaceTo] = useState("");
  const [replacementError, setReplacementError] = useState("");
  const [filter, setFilter] = useState("");
  const [copyFeedback, setCopyFeedback] = useState("");
  const [copyError, setCopyError] = useState("");
  const dirty = isVoiceSettingsDirty(settings, initial);
  useUnsavedChanges(dirty);
  const ruleNames = settings.app_rules.map((rule) => rule.executable.trim().toLowerCase());
  const ruleError = ruleNames.some((name, index) => name && ruleNames.indexOf(name) !== index)
    ? "同一个应用只能有一条规则，请合并重复规则。"
    : settings.app_rules.some(
          (rule) =>
            !rule.executable.trim() || rule.executable !== rule.executable.trim() || /[/\\\0]/.test(rule.executable),
        )
      ? "应用规则需要不含路径和首尾空格的进程文件名。"
      : "";
  const save = useMutation({
    mutationFn: saveVoiceSettings,
    onSuccess: (_, value) => {
      client.setQueryData(["voice-settings"], value);
      setSettings(value);
    },
  });
  const cancel = useMutation({ mutationFn: cancelVoiceInput });
  const active = ["recording", "recognizing", "polishing"].includes(status?.phase ?? "");
  const set = <K extends keyof VoiceSettings>(key: K, value: VoiceSettings[K]) => {
    save.reset();
    setSettings((current) => ({ ...current, [key]: value }));
  };
  // 旧设置只有设备名字：先按 id 命中，再按名字，下拉与已保存配置保持一致。
  const selectedDevice =
    (settings.microphone_id ? devices.find((device) => device.id === settings.microphone_id) : undefined) ??
    (settings.microphone ? devices.find((device) => device.name === settings.microphone) : undefined);
  const deviceValue = selectedDevice
    ? (selectedDevice.id ?? selectedDevice.name)
    : (settings.microphone_id ?? settings.microphone ?? "");
  const chooseDevice = (value: string) => {
    const device = devices.find((item) => (item.id ?? item.name) === value);
    save.reset();
    setSettings((current) => ({
      ...current,
      microphone: device?.name ?? null,
      microphone_id: device?.id ?? null,
    }));
  };
  const copy = async (text: string) => {
    setCopyError("");
    setCopyFeedback("");
    try {
      await navigator.clipboard.writeText(text);
      setCopyFeedback("已复制到剪贴板");
    } catch {
      setCopyError("复制失败，请选中文字复制。");
    }
  };
  const addWord = () => {
    const word = wordDraft.trim();
    if (!word || word.length > 80 || word.includes("\0")) {
      setWordError("请输入 1–80 字的术语。");
      return;
    }
    if (settings.vocabulary.some((value) => value.toLocaleLowerCase() === word.toLocaleLowerCase())) {
      setWordError("该术语已在词典中。");
      return;
    }
    if (settings.vocabulary.length >= 256) {
      setWordError("词典已达到 256 项上限。");
      return;
    }
    set("vocabulary", [...settings.vocabulary, word]);
    setWordDraft("");
    setWordError("");
  };
  const addReplacement = () => {
    const from = replaceFrom.trim();
    const to = replaceTo.trim();
    if (
      !from ||
      !to ||
      from.length > 80 ||
      to.length > 80 ||
      [...from, ...to].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)
    ) {
      setReplacementError("请输入 1–80 字的原词和替换词，不能包含控制字符。");
      return;
    }
    const replacements = settings.replacements ?? [];
    if (
      replacements.length >= 256 ||
      replacements.some((rule) => !rule.executable && rule.from.toLowerCase() === from.toLowerCase())
    ) {
      setReplacementError("原词已存在，或已达到 256 项上限。");
      return;
    }
    set("replacements", [...replacements, { from, to, executable: null, word_boundary: false }]);
    setReplaceFrom("");
    setReplaceTo("");
    setReplacementError("");
  };
  const errors = [save.error, cancel.error, statusError, copyError, ruleError].filter(Boolean);
  return (
    <>
      <ToolPageHead
        title="智能输入法"
        help="录音经 MMX 转写后写入原输入位置；只在原输入框写入文字，不发送消息或执行命令。"
        actions={
          <div className="flex items-center gap-3">
            <span role="status" className="text-muted-foreground text-sm">
              {dirty ? "尚未保存" : save.isSuccess ? "设置已保存" : ""}
            </span>
            <Button
              disabled={
                save.isPending ||
                Boolean(ruleError) ||
                (!dirty && initial.provider === "minimax") ||
                (settings.enabled && !authenticated)
              }
              onClick={() => save.mutate({ ...settings, provider: "minimax" })}
            >
              {save.isPending ? "保存中…" : "保存设置"}
            </Button>
          </div>
        }
      />
      {errors.map((error, index) => (
        <p role="alert" key={index} className="text-destructive mb-3 text-sm">
          {errorText(error)}
        </p>
      ))}
      <Tabs defaultValue="input" activationMode="manual">
        <TabsList aria-label="智能输入法设置">
          <TabsTrigger value="input">输入</TabsTrigger>
          <TabsTrigger value="dictionary">个人词典</TabsTrigger>
          <TabsTrigger value="apps">应用规则</TabsTrigger>
          <TabsTrigger value="advanced">高级设置</TabsTrigger>
        </TabsList>
        <TabsContent value="input" className="space-y-4">
          <StaggerList className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.45fr)_minmax(300px,1fr)]">
            <div className="min-w-0 space-y-4">
              <Card as="section" className="min-w-0 p-4" aria-label="输入状态">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <span
                      className={`bg-primary/10 text-primary flex size-11 items-center justify-center rounded-xl ${status?.phase === "recording" ? "motion-safe:animate-pulse" : ""}`}
                    >
                      <AudioLines className="size-6" aria-hidden="true" />
                    </span>
                    <div>
                      <h2 className="text-base leading-6 font-semibold">
                        {initial.enabled ? (phases[status?.phase ?? "idle"] ?? "等待输入") : "智能输入法未启用"}
                      </h2>
                      {status?.executable && (
                        <p className="text-muted-foreground mt-0.5 text-sm">
                          {status.executable} · {scenes[status.scene] ?? "普通文本"}
                          {status.matched_rule ? " · 应用规则" : " · 默认规则"}
                        </p>
                      )}
                    </div>
                  </div>
                  {active && (
                    <Button variant="outline" size="sm" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
                      <Square className="size-3" aria-hidden="true" />
                      取消当前输入
                    </Button>
                  )}
                </div>
                <div className="mt-4 flex items-center gap-3 border-t pt-4">
                  <kbd className="bg-control flex h-11 min-w-16 items-center justify-center rounded-lg border px-3 font-mono text-sm shadow-xs">
                    Alt
                  </kbd>
                  <div className="text-sm">
                    <p className="font-medium">
                      {status?.phase === "recording"
                        ? "松开左 Alt 结束录音"
                        : active
                          ? "正在处理本次录音"
                          : status?.recorder_ready === false
                            ? "等待麦克风就绪"
                            : "按住左 Alt 说话"}
                    </p>
                    <p className="text-muted-foreground mt-0.5">
                      {active
                        ? "完成后写入原位置 · Esc 取消"
                        : status?.recorder_ready === false
                          ? "准备完成后再开始说话"
                          : "松开转写并输入 · Esc 取消"}
                    </p>
                  </div>
                </div>
                {initial.enabled && !active && (
                  <Button
                    className="mt-3"
                    variant="outline"
                    size="sm"
                    disabled={dirty || save.isPending || status?.phase === "preparing"}
                    onClick={() => save.mutate({ ...settings, provider: "minimax" })}
                  >
                    <RefreshCw className="size-3.5" aria-hidden="true" />
                    重新准备麦克风
                  </Button>
                )}
                {(status?.context_available || status?.executable) && (
                  <p className="text-muted-foreground mt-3 flex items-start gap-2 text-[0.8125rem]">
                    <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      {status.context_available ? "已读取光标附近文本；" : ""}
                      {status.position_guard
                        ? "已保护光标、选区和附近文字，等待期间请保持输入位置。"
                        : status.executable
                          ? "此输入框仅支持焦点检查，等待期间请勿移动光标或编辑文字。"
                          : "等待期间请保持输入位置。"}
                      <HelpTooltip label="输入位置保护的范围">
                        仅在本机核对选区和附近文字，不向 MMX
                        发送。无法读取位置的控件仍检查窗口与焦点；这类控件不会自动检测同框光标移动。
                      </HelpTooltip>
                    </span>
                  </p>
                )}
                {status?.error && (
                  <p role="alert" className="text-destructive mt-4 rounded-md border border-current/20 p-3 text-sm">
                    {status.error}
                  </p>
                )}
                {status?.notice && !status.error && (
                  <p className="text-muted-foreground mt-3 text-[0.8125rem]">{status.notice}</p>
                )}
              </Card>
              <Card as="section" className="min-w-0 p-4" aria-label="本次输入结果">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-sm font-semibold">最近可恢复结果</h2>
                  {status?.text && (
                    <Button variant="outline" size="sm" onClick={() => void copy(status.text!)}>
                      <Copy className="size-3.5" aria-hidden="true" />
                      复制结果
                    </Button>
                  )}
                </div>
                {status?.text ? (
                  <>
                    <label className="sr-only" htmlFor="smart-input-result">
                      输入结果
                    </label>
                    <Textarea
                      id="smart-input-result"
                      value={status.text}
                      readOnly
                      rows={7}
                      className="bg-background/60 max-h-80 resize-none text-base leading-relaxed"
                    />
                    <p className="text-muted-foreground mt-2 text-[0.8125rem]">
                      {status.delivery_state === "sent"
                        ? "输入事件已发送，请核对目标；系统未提供文字接收回执。"
                        : status.delivery_state === "copied"
                          ? "结果已复制，尚未自动写入。"
                          : "写入失败时可复制恢复；重试前请核对目标已有内容。"}
                    </p>
                    {status.raw_text && status.raw_text !== status.text && (
                      <details className="mt-3 border-t pt-3">
                        <summary className="cursor-pointer text-sm">查看原始转写</summary>
                        <p className="text-muted-foreground mt-3 text-sm whitespace-pre-wrap">{status.raw_text}</p>
                      </details>
                    )}
                  </>
                ) : (
                  <EmptyState
                    className="py-6"
                    illustration={<DrawerArt className="w-[132px]" />}
                    title={STATE_COPY.empty.title}
                    description="说出或键入文字后，识别结果会出现在这里。"
                    quote={STATE_COPY.empty.quote}
                    quoteBy={STATE_COPY.empty.quoteBy}
                  />
                )}
                {copyFeedback && (
                  <p role="status" className="text-primary mt-3 flex items-center gap-2 text-sm">
                    <Check className="size-4" aria-hidden="true" />
                    {copyFeedback}
                  </p>
                )}
              </Card>
            </div>
            <div className="min-w-0 space-y-4">
              <Card as="section" className="min-w-0 p-4" aria-label="输入设置">
                <div className="flex items-center justify-between gap-4">
                  <label htmlFor="smart-input-enabled" className="text-sm font-semibold">
                    启用智能输入法
                  </label>
                  <Switch
                    id="smart-input-enabled"
                    checked={settings.enabled}
                    onCheckedChange={(value) => set("enabled", value)}
                    disabled={save.isPending}
                  />
                </div>
                <p className="text-muted-foreground mt-2 text-[0.8125rem] leading-relaxed">
                  录音会上传 MiniMax 转写，需要联网；修改后保存生效。
                </p>
                <div className="mt-4 space-y-3">
                  <div>
                    <label htmlFor="voice-microphone" className="mb-1.5 flex items-center gap-2 text-sm font-medium">
                      <Mic className="size-4" aria-hidden="true" />
                      麦克风
                    </label>
                    <NativeSelect
                      id="voice-microphone"
                      value={deviceValue}
                      onChange={(event) => chooseDevice(event.target.value)}
                      className="w-full"
                    >
                      <option value="">系统默认设备</option>
                      {deviceValue && !selectedDevice && (
                        <option value={deviceValue}>{settings.microphone ?? "已保存的录音设备"}（不可用）</option>
                      )}
                      {devices.map((device, index) => {
                        const hint = [device.device_type === "麦克风" ? "" : device.device_type, device.interface_type]
                          .filter(Boolean)
                          .join(" · ");
                        return (
                          <option key={`${device.id ?? device.name}-${index}`} value={device.id ?? device.name}>
                            {hint ? `${device.name}（${hint}）` : device.name}
                          </option>
                        );
                      })}
                    </NativeSelect>
                    {Boolean(devicesError) && (
                      <p role="alert" className="text-destructive mt-2 text-[0.8125rem]">
                        {errorText(devicesError)}
                      </p>
                    )}
                  </div>
                  <div>
                    <label htmlFor="voice-language" className="mb-2 block text-sm font-medium">
                      识别语言
                    </label>
                    <NativeSelect
                      id="voice-language"
                      value={settings.language ?? ""}
                      onChange={(event) => set("language", event.target.value || null)}
                      className="w-full"
                    >
                      <option value="">自动检测</option>
                      <option value="zh">中文</option>
                      <option value="en">英文</option>
                      <option value="ja">日文</option>
                    </NativeSelect>
                  </div>
                </div>
                <div className="mt-4 border-t pt-3">
                  <div className="flex items-center justify-between gap-3">
                    <label htmlFor="voice-polish" className="flex items-center gap-2 text-sm font-medium">
                      <Sparkles className="size-4" aria-hidden="true" />
                      智能整理
                    </label>
                    <Switch
                      id="voice-polish"
                      checked={settings.polish}
                      onCheckedChange={(value) => set("polish", value)}
                    />
                  </div>
                  <p className="text-muted-foreground mt-1.5 text-[0.8125rem] leading-relaxed">
                    由 MMX 补标点、整理段落；代码与终端保留原转写。
                  </p>
                </div>
              </Card>
              <Card as="section" className="min-w-0 p-4" aria-label="MMX 连接">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-sm font-semibold">MMX 连接</h2>
                  <Button variant="ghost" size="icon" aria-label="刷新 MMX 连接" disabled={checking} onClick={refresh}>
                    <RefreshCw className={`size-4 ${checking ? "motion-safe:animate-spin" : ""}`} />
                  </Button>
                </div>
                <p role="status" className="mt-2 flex items-center gap-2 text-sm">
                  <span className={`size-2 rounded-full ${authenticated ? "bg-primary" : "bg-muted-foreground"}`} />
                  {checking ? "正在检查连接" : authenticated ? "已认证" : "尚未确认认证"}
                </p>
                {Boolean(accountError) && (
                  <p role="alert" className="text-destructive mt-2 text-[0.8125rem]">
                    {errorText(accountError)}
                  </p>
                )}
                {!authenticated && !checking && (
                  <p className="text-muted-foreground mt-2 text-[0.8125rem] leading-relaxed">
                    认证未确认，暂不能保存启用设置。请登录后刷新。
                  </p>
                )}
              </Card>
            </div>
          </StaggerList>
        </TabsContent>
        <TabsContent value="dictionary">
          <Card as="section" className="min-w-0 p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold">个人词典</h2>
              <span className="text-muted-foreground text-sm tabular-nums">{settings.vocabulary.length} / 256</span>
            </div>
            <p className="text-muted-foreground mb-3 text-sm">用于纠正确定的同音词；需启用智能整理。</p>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                addWord();
              }}
              className="mb-3 flex gap-2"
            >
              <Input
                aria-label="新增词典术语"
                placeholder="术语"
                value={wordDraft}
                onChange={(event) => {
                  setWordDraft(event.target.value);
                  setWordError("");
                }}
                maxLength={80}
              />
              <Button type="submit" variant="outline">
                <Plus className="size-4" aria-hidden="true" />
                添加术语
              </Button>
            </form>
            {wordError && (
              <p role="alert" className="text-destructive mb-3 text-sm">
                {wordError}
              </p>
            )}
            <Input
              aria-label="搜索词典"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              className="mb-3"
              placeholder="搜索术语"
            />
            {!settings.vocabulary.length && <p className="text-muted-foreground py-8 text-center text-sm">词典为空</p>}
            <StaggerList className="max-h-[55vh] divide-y overflow-y-auto">
              {settings.vocabulary
                .filter((word) => word.toLocaleLowerCase().includes(filter.toLocaleLowerCase()))
                .map((word) => (
                  <div key={word} className="flex items-center justify-between gap-3 py-3">
                    <span className="min-w-0 text-sm break-words">{word}</span>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`删除术语 ${word}`}
                      onClick={() =>
                        set(
                          "vocabulary",
                          settings.vocabulary.filter((value) => value !== word),
                        )
                      }
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                    </Button>
                  </div>
                ))}
            </StaggerList>
            <div className="mt-4 border-t pt-4">
              <h2 className="text-sm font-semibold">词语替换</h2>
              <p className="text-muted-foreground mt-1.5 text-sm">
                关闭智能整理时仍生效；长词优先，结果不再次匹配，英文忽略大小写。
              </p>
              <form
                className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto]"
                onSubmit={(event) => {
                  event.preventDefault();
                  addReplacement();
                }}
              >
                <Input
                  aria-label="替换原词"
                  value={replaceFrom}
                  onChange={(event) => setReplaceFrom(event.target.value)}
                  maxLength={80}
                  placeholder="原词"
                />
                <Input
                  aria-label="替换目标词"
                  value={replaceTo}
                  onChange={(event) => setReplaceTo(event.target.value)}
                  maxLength={80}
                  placeholder="替换词"
                />
                <Button type="submit" variant="outline">
                  添加替换
                </Button>
              </form>
              {replacementError && (
                <p role="alert" className="text-destructive mt-3 text-sm">
                  {replacementError}
                </p>
              )}
              <div className="mt-3 max-h-72 space-y-3 overflow-y-auto">
                {(settings.replacements ?? []).map((rule, index) => (
                  <div key={index} className="space-y-3 border-b py-3">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-sm break-words">
                        {rule.from} → {rule.to}
                      </span>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`删除替换 ${index + 1}`}
                        onClick={() =>
                          set(
                            "replacements",
                            settings.replacements?.filter((_, i) => i !== index),
                          )
                        }
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                    <div className="grid items-center gap-3 sm:grid-cols-[1fr_auto]">
                      <Input
                        aria-label={`替换 ${index + 1} 应用范围`}
                        placeholder="全部应用；填写进程文件名可限定范围"
                        value={rule.executable ?? ""}
                        onChange={(event) =>
                          set(
                            "replacements",
                            settings.replacements?.map((item, i) =>
                              i === index ? { ...item, executable: event.target.value || null } : item,
                            ),
                          )
                        }
                      />
                      <div className="flex items-center gap-2">
                        <label htmlFor={`replacement-boundary-${index}`} className="flex items-center gap-2 text-sm">
                          <Switch
                            id={`replacement-boundary-${index}`}
                            checked={rule.word_boundary}
                            onCheckedChange={(value) =>
                              set(
                                "replacements",
                                settings.replacements?.map((item, i) =>
                                  i === index ? { ...item, word_boundary: value } : item,
                                ),
                              )
                            }
                          />
                          完整词匹配
                        </label>
                        <HelpTooltip label="完整词匹配的边界">
                          按字母、数字和下划线判断边界，不会对连续汉字分词。
                        </HelpTooltip>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
            {settings.vocabulary.length > 0 &&
              !settings.vocabulary.some((word) => word.toLocaleLowerCase().includes(filter.toLocaleLowerCase())) && (
                <EmptyState
                  className="py-6"
                  illustration={<SearchArt className="w-[160px]" />}
                  title={STATE_COPY["no-results"].title}
                  description="搜索词没有命中任何术语。"
                  quote={STATE_COPY["no-results"].quote}
                  quoteBy={STATE_COPY["no-results"].quoteBy}
                  action={
                    <Button type="button" size="sm" variant="outline" onClick={() => setFilter("")}>
                      {STATE_COPY["no-results"].action}
                    </Button>
                  }
                />
              )}
          </Card>
        </TabsContent>
        <TabsContent value="apps">
          <Card as="section" className="min-w-0 p-4">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-semibold">应用规则</h2>
              <Button
                variant="outline"
                disabled={settings.app_rules.length >= 128}
                onClick={() => set("app_rules", [...settings.app_rules, { executable: "", scene: "plain" }])}
              >
                <Plus className="size-4" aria-hidden="true" />
                添加应用规则
              </Button>
            </div>
            <p className="text-muted-foreground mb-3 text-sm">
              按进程文件名覆盖自动场景，最多 128 项；未匹配的应用按普通文本处理。
            </p>
            {!settings.app_rules.length && (
              <EmptyState
                className="py-6"
                illustration={<SlotArt className="w-[160px]" />}
                title={STATE_COPY.unconfigured.title}
                description="添加一条规则，按进程文件名指定输入场景。"
                quote={STATE_COPY.unconfigured.quote}
                quoteBy={STATE_COPY.unconfigured.quoteBy}
                action={
                  <Button
                    size="sm"
                    onClick={() => set("app_rules", [...settings.app_rules, { executable: "", scene: "plain" }])}
                  >
                    {STATE_COPY.unconfigured.action}
                  </Button>
                }
              />
            )}
            <StaggerList className="max-h-[55vh] space-y-3 overflow-y-auto">
              {settings.app_rules.map((rule, index) => (
                <div
                  key={index}
                  className="grid items-center gap-3 border-b py-4 sm:grid-cols-[minmax(0,1fr)_160px_40px]"
                >
                  <div className="space-y-2">
                    <label className="block text-sm" htmlFor={`app-executable-${index}`}>
                      进程文件名
                    </label>
                    <Input
                      id={`app-executable-${index}`}
                      aria-label={`规则 ${index + 1} 进程文件名`}
                      value={rule.executable}
                      onChange={(event) =>
                        set(
                          "app_rules",
                          settings.app_rules.map((item, i) =>
                            i === index ? { ...item, executable: event.target.value } : item,
                          ),
                        )
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="block text-sm" htmlFor={`app-scene-${index}`}>
                      输入场景
                    </label>
                    <NativeSelect
                      id={`app-scene-${index}`}
                      className="w-full"
                      aria-label={`规则 ${index + 1} 场景`}
                      value={rule.scene}
                      onChange={(event) =>
                        set(
                          "app_rules",
                          settings.app_rules.map((item, i) =>
                            i === index ? { ...item, scene: event.target.value as typeof rule.scene } : item,
                          ),
                        )
                      }
                    >
                      {Object.entries(scenes).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </NativeSelect>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`移除规则 ${index + 1}`}
                    onClick={() =>
                      set(
                        "app_rules",
                        settings.app_rules.filter((_, i) => i !== index),
                      )
                    }
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </Button>
                  <div className="grid gap-3 sm:col-span-3 sm:grid-cols-3">
                    <label className="block space-y-2 text-sm">
                      写入方式
                      <NativeSelect
                        className="w-full"
                        aria-label={`规则 ${index + 1} 写入方式`}
                        value={rule.delivery ?? ""}
                        onChange={(event) =>
                          set(
                            "app_rules",
                            settings.app_rules.map((item, i) =>
                              i === index
                                ? { ...item, delivery: (event.target.value as typeof rule.delivery) || null }
                                : item,
                            ),
                          )
                        }
                      >
                        <option value="">跟随全局设置</option>
                        {Object.entries(deliveries).map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </NativeSelect>
                    </label>
                    {(["read_context", "polish"] as const).map((key) => (
                      <label key={key} className="block space-y-2 text-sm">
                        {key === "read_context" ? "局部上下文" : "智能整理"}
                        <NativeSelect
                          className="w-full"
                          aria-label={`规则 ${index + 1} ${key === "read_context" ? "局部上下文" : "智能整理"}`}
                          value={rule[key] == null ? "" : String(rule[key])}
                          onChange={(event) =>
                            set(
                              "app_rules",
                              settings.app_rules.map((item, i) =>
                                i === index
                                  ? { ...item, [key]: event.target.value === "" ? null : event.target.value === "true" }
                                  : item,
                              ),
                            )
                          }
                        >
                          <option value="">跟随全局设置</option>
                          <option value="false">禁用</option>
                          <option value="true">启用</option>
                        </NativeSelect>
                      </label>
                    ))}
                  </div>
                  {rule.delivery && rule.delivery !== "unicode" && (
                    <p className="text-muted-foreground text-sm sm:col-span-3">
                      此规则会覆盖系统剪贴板并保留结果；不会自动恢复原内容。
                    </p>
                  )}
                </div>
              ))}
            </StaggerList>
          </Card>
        </TabsContent>
        <TabsContent value="advanced">
          <Card as="section" className="space-y-4 p-4">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Settings2 className="size-4" aria-hidden="true" />
              上下文与写入
            </h2>
            <SettingRow
              id="voice-context"
              title="读取局部上下文"
              checked={settings.read_context}
              onChange={(value) => set("read_context", value)}
              description="读取光标附近的文本。开启智能整理时，局部文本与转写会发送给 MiniMax；密码控件不读取。"
            />
            <SettingRow
              id="voice-clipboard"
              title="使用剪贴板粘贴"
              checked={settings.clipboard_delivery}
              onChange={(value) => set("clipboard_delivery", value)}
              description="每次写入会更新系统剪贴板为输入结果，并保留它供恢复。多行结果需要此方式；终端中的多行结果只保留供核对。"
            />
            <p className="text-muted-foreground border-t pt-4 text-sm leading-relaxed">
              Esc 停止本地任务并丢弃迟到结果；已发送的请求仍可能产生用量，失败不自动重试。
            </p>
            <details className="border-t pt-4">
              <summary className="cursor-pointer text-sm font-medium">阶段耗时与诊断</summary>
              <p className="text-muted-foreground mt-2 max-w-xl text-sm">
                仅在本次运行内保留最近 100 次阶段时间与结果分类，不保存录音、正文或上下文；采集启动从长按确认后计时。
              </p>
              <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
                {Object.entries({
                  capture_start_ms: "采集启动",
                  transcribe_ms: "转写",
                  polish_ms: "整理",
                  delivery_ms: "写入",
                  release_to_delivery_ms: "松键到交付",
                }).map(([key, label]) => (
                  <div key={key}>
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="tabular-nums">
                      {status?.timings?.[key as keyof NonNullable<VoiceStatus["timings"]>] == null
                        ? STATE_COPY.empty.title
                        : `${status.timings[key as keyof NonNullable<VoiceStatus["timings"]>]} ms`}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="text-muted-foreground mt-3 text-sm">
                已记录 {status?.diagnostics?.length ?? 0} 次。转写最多等待 90 秒，整理最多等待 20
                秒；整理超时回退原转写。
              </p>
              <Button
                className="mt-3"
                variant="outline"
                disabled={!status?.diagnostics?.length}
                onClick={() =>
                  void copy(JSON.stringify({ schema_version: 1, diagnostics: status?.diagnostics }, null, 2))
                }
              >
                复制诊断数据
              </Button>
              {copyFeedback && (
                <p role="status" className="mt-2 text-sm">
                  {copyFeedback}
                </p>
              )}
            </details>
          </Card>
        </TabsContent>
      </Tabs>
    </>
  );
}

function SettingRow({
  id,
  title,
  checked,
  onChange,
  description,
}: {
  id: string;
  title: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  description: string;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="max-w-xl">
        <label htmlFor={id} className="text-sm font-medium">
          {title}
        </label>
        <p className="text-muted-foreground mt-1 text-[0.8125rem] leading-relaxed">{description}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

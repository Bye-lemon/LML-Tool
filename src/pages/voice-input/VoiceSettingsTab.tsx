import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SettingsRow } from "@/components/settings/SettingsRow";
import { Switch } from "@/components/ui/switch";
import { HelpTooltip } from "@/components/ui/tooltip";
import type { VoiceDevice, VoiceSettings, VoiceStatus } from "@/lib/voice-input";
import { messageOf } from "./voice-model";

type SetVoiceSetting = <K extends keyof VoiceSettings>(key: K, value: VoiceSettings[K]) => void;

export interface VoiceSettingsTabProps {
  settings: VoiceSettings;
  set: SetVoiceSetting;
  devices: VoiceDevice[];
  devicesError: unknown;
  status?: VoiceStatus;
}

const timingFields: Array<{ key: keyof NonNullable<VoiceStatus["timings"]>; label: string }> = [
  { key: "capture_start_ms", label: "采集启动" },
  { key: "transcribe_ms", label: "转写" },
  { key: "polish_ms", label: "整理" },
  { key: "delivery_ms", label: "写入" },
  { key: "release_to_delivery_ms", label: "松键到交付" },
];

export function VoiceSettingsTab({ settings, set, devices, devicesError, status }: VoiceSettingsTabProps) {
  const [copyMessage, setCopyMessage] = useState("");
  const [copyError, setCopyError] = useState("");
  const selectedDevice =
    (settings.microphone_id ? devices.find((device) => device.id === settings.microphone_id) : undefined) ??
    (settings.microphone ? devices.find((device) => device.name === settings.microphone) : undefined);
  const deviceValue = selectedDevice
    ? (selectedDevice.id ?? selectedDevice.name)
    : (settings.microphone_id ?? settings.microphone ?? "");
  const micItems = [
    { value: "__default__", label: "系统默认设备" },
    ...(deviceValue && !selectedDevice
      ? [{ value: deviceValue, label: `${settings.microphone ?? "已保存的录音设备"}（不可用）` }]
      : []),
    ...devices.map((device, index) => {
      const hint = [device.device_type === "麦克风" ? "" : device.device_type, device.interface_type]
        .filter(Boolean)
        .join(" · ");
      return {
        value: device.id ?? device.name ?? `device-${index}`,
        label: hint ? `${device.name}（${hint}）` : device.name,
      };
    }),
  ];
  const chooseDevice = (value: string) => {
    if (value === "__default__") {
      set("microphone", null);
      set("microphone_id", null);
      return;
    }
    const device = devices.find((item) => (item.id ?? item.name) === value);
    set("microphone", device?.name ?? null);
    set("microphone_id", device?.id ?? null);
  };
  const diagnostics = status?.diagnostics ?? [];
  const copyDiagnostics = async () => {
    setCopyMessage("");
    setCopyError("");
    try {
      await navigator.clipboard.writeText(
        JSON.stringify({ schema_version: 1, diagnostics: status?.diagnostics ?? [] }, null, 2),
      );
      setCopyMessage("已复制到剪贴板");
    } catch {
      setCopyError("复制失败，请重试。");
    }
  };

  return (
    <div className="space-y-4">
      <div className="responsive-panels items-stretch">
        <Card as="section" className="flex min-w-0 flex-col p-4">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold">
            输入设备
            <HelpTooltip label="输入设备说明">识别语种由 DeepSeek 自动检测，支持中文、英语、日语、韩语等。</HelpTooltip>
          </h2>
          <div className="mt-3 space-y-4">
            <SettingsRow title="麦克风" htmlFor="voice-microphone">
              <Select value={deviceValue || "__default__"} items={micItems} onValueChange={chooseDevice}>
                <SelectTrigger id="voice-microphone" aria-label="麦克风" className="w-full min-w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {micItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </SettingsRow>
            {devicesError ? (
              <p role="alert" className="text-destructive text-sm">
                {messageOf(devicesError)}
              </p>
            ) : null}
            <SettingsRow
              title="智能整理"
              htmlFor="voice-polish"
              description="由 DeepSeek 补标点、整理段落；代码与终端保留原转写。"
            >
              <Switch id="voice-polish" checked={settings.polish} onCheckedChange={(value) => set("polish", value)} />
            </SettingsRow>
            <SettingsRow title="预录缓冲" htmlFor="voice-pre-roll" description="保持麦克风采集，补全开口瞬间。">
              <Switch
                id="voice-pre-roll"
                checked={settings.pre_roll_enabled ?? false}
                onCheckedChange={(value) => set("pre_roll_enabled", value)}
              />
            </SettingsRow>
          </div>
        </Card>

        <Card as="section" className="flex min-w-0 flex-col p-4">
          <h2 className="text-sm font-semibold">上下文与写入</h2>
          <div className="mt-3 space-y-4">
            <SettingsRow
              title="读取局部上下文"
              htmlFor="voice-context"
              description="读取光标附近的文本。开启智能整理时，局部文本与转写会发送给 DeepSeek；密码控件不读取。"
            >
              <Switch
                id="voice-context"
                checked={settings.read_context}
                onCheckedChange={(value) => set("read_context", value)}
              />
            </SettingsRow>
            <SettingsRow
              title="使用剪贴板粘贴"
              htmlFor="voice-clipboard"
              description="每次写入会覆盖系统剪贴板并保留结果。多行结果需要此方式；终端中的多行结果只保留供核对。"
            >
              <Switch
                id="voice-clipboard"
                checked={settings.clipboard_delivery}
                onCheckedChange={(value) => set("clipboard_delivery", value)}
              />
            </SettingsRow>
            <p className="text-muted-foreground border-t pt-4 text-[13px] leading-relaxed">
              Esc 只停止本地任务；已发送的请求仍可能计费，失败不自动重试。
            </p>
          </div>
        </Card>
      </div>

      <Card as="section" className="min-w-0 p-4" aria-label="诊断">
        <h2 className="text-sm font-semibold">诊断</h2>
        <details className="mt-3">
          <summary className="cursor-pointer text-sm font-medium">阶段耗时与诊断</summary>
          <p className="text-muted-foreground mt-2 max-w-xl text-sm leading-relaxed">
            仅本次运行内保留最近 100 次阶段时间与结果分类，不保存录音、正文或上下文；采集启动从长按确认后计时。
          </p>
          <dl className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
            {timingFields.map(({ key, label }) => {
              const value = status?.timings?.[key];
              return (
                <div key={key}>
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="tabular-nums">{value == null ? "—" : `${value} ms`}</dd>
                </div>
              );
            })}
          </dl>
          <p className="text-muted-foreground mt-3 text-sm leading-relaxed">
            已记录 {diagnostics.length} 次。转写最多等待 90 秒，整理最多等待 20 秒；整理超时回退原转写。
          </p>
          <Button
            type="button"
            className="mt-3"
            variant="outline"
            disabled={!diagnostics.length}
            onClick={() => void copyDiagnostics()}
          >
            复制诊断数据
          </Button>
          {copyMessage ? (
            <p role="status" className="text-primary mt-2 text-sm">
              {copyMessage}
            </p>
          ) : null}
          {copyError ? (
            <p role="alert" className="text-destructive mt-2 text-sm">
              {copyError}
            </p>
          ) : null}
        </details>
      </Card>
    </div>
  );
}

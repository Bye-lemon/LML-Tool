import type { VoiceSettings, VoiceScene } from "@/lib/voice-input";

export const MAX_VOCABULARY = 256;
export const MAX_REPLACEMENTS = 256;
export const MAX_APP_RULES = 128;

export const scenes: Record<VoiceScene, string> = {
  plain: "普通文本",
  chat: "聊天",
  document: "文档",
  code: "代码",
  terminal: "终端",
};

export const deliveries = {
  unicode: "直接输入",
  ctrl_v: "Ctrl+V 粘贴",
  shift_insert: "Shift+Insert 粘贴",
  ctrl_shift_v: "Ctrl+Shift+V 粘贴",
  copy_only: "仅复制",
} as const;

export const phases: Record<string, string> = {
  preparing: "正在准备麦克风",
  idle: "等待输入",
  recording: "正在聆听",
  recognizing: "DeepSeek 正在转写",
  polishing: "DeepSeek 正在整理",
  ready: "等待写入",
  failed: "需要处理",
};

export type PatchVoiceSettings = (updater: (current: VoiceSettings) => VoiceSettings) => void;

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 只比较用户可编辑字段；保存时固定写入的 provider 不参与脏判断。 */
export function isVoiceSettingsDirty(current: VoiceSettings, initial: VoiceSettings): boolean {
  return JSON.stringify(editableVoiceSettings(current)) !== JSON.stringify(editableVoiceSettings(initial));
}

export function editableVoiceSettings(settings: VoiceSettings) {
  return {
    enabled: settings.enabled,
    microphone: settings.microphone ?? null,
    microphone_id: settings.microphone_id ?? null,
    polish: settings.polish,
    read_context: settings.read_context,
    clipboard_delivery: settings.clipboard_delivery,
    vocabulary: settings.vocabulary ?? [],
    replacements: settings.replacements ?? [],
    app_rules: settings.app_rules ?? [],
    pre_roll_enabled: settings.pre_roll_enabled ?? false,
    save_history: settings.save_history ?? false,
  };
}

/** 应用规则的持久校验；重复、空白、首尾空格、路径分隔符或空字符都不允许保存。 */
export function appRuleError(rules: VoiceSettings["app_rules"]): string {
  const names = rules.map((rule) => rule.executable.trim().toLowerCase());
  if (names.some((name, index) => name && names.indexOf(name) !== index)) {
    return "同一个应用只能有一条规则，请合并重复规则。";
  }
  if (
    rules.some(
      (rule) =>
        !rule.executable.trim() || rule.executable !== rule.executable.trim() || /[/\\\0]/.test(rule.executable),
    )
  ) {
    return "应用规则需要不含路径和首尾空格的进程文件名。";
  }
  return "";
}

/** 保存前的统一约束：规则校验错误或启用但服务未就绪时阻止提交。 */
export function voiceSaveBlocker(settings: VoiceSettings, providerReady: boolean): string {
  const rule = appRuleError(settings.app_rules);
  if (rule) return rule;
  if (settings.enabled && !providerReady) return "DeepSeek 服务尚未就绪，不能保存启用设置。";
  return "";
}

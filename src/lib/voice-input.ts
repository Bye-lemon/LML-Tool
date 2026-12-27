import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta, wrapSpectaVoid } from "@/lib/command-error";

export type VoiceScene = "plain" | "chat" | "document" | "code" | "terminal";
export type VoiceDelivery = "unicode" | "ctrl_v" | "shift_insert" | "ctrl_shift_v" | "copy_only";
export interface VoiceReplacement {
  from: string;
  to: string;
  executable: string | null;
  word_boundary: boolean;
}
export interface VoiceDevice {
  /** cpal 的稳定设备标识；后端无法提供时为 null，改用 name 匹配。 */
  id: string | null;
  name: string;
  /** 设备类别（如「麦克风」「耳麦」），后端未提供时为空串。 */
  device_type: string;
  /** 连接方式（如「内置」「USB」），后端未提供时为空串。 */
  interface_type: string;
}
export interface VoiceSettings {
  clipboard_delivery: boolean;
  enabled: boolean;
  microphone: string | null;
  /** 优先按设备 id 选择，找不到再按 microphone 名字；旧设置没有该字段。 */
  microphone_id?: string | null;
  provider: string | null;
  vocabulary: string[];
  app_rules: {
    executable: string;
    scene: VoiceScene;
    delivery?: VoiceDelivery | null;
    read_context?: boolean | null;
    polish?: boolean | null;
  }[];
  replacements?: VoiceReplacement[];
  read_context: boolean;
  polish: boolean;
  /** 预录缓冲：启用语音输入期间保持麦克风采集；默认关闭。 */
  pre_roll_enabled: boolean;
  /** 仅在本机保存听写历史；默认关闭。 */
  save_history: boolean;
}
export interface VoiceStatus {
  phase: string;
  text: string | null;
  raw_text: string | null;
  error: string | null;
  context_available: boolean;
  scene: VoiceScene;
  executable: string;
  audio_level?: number;
  recorder_ready?: boolean;
  position_guard?: boolean;
  overlay_phase?: string;
  timings?: Partial<
    Record<
      "capture_start_ms" | "recording_ms" | "transcribe_ms" | "polish_ms" | "delivery_ms" | "release_to_delivery_ms",
      number | null
    >
  >;
  diagnostics?: { timings: VoiceStatus["timings"]; outcome: string }[];
  matched_rule?: boolean;
  delivery_state?: "" | "sent" | "copied" | "blocked";
  /** 录音中断等提示；不表示本次输入失败。 */
  notice?: string | null;
}
export interface VoiceProviderStatus {
  ready: boolean;
  model: string;
  problem: string | null;
}
export interface VoiceHistoryEntry {
  id: string;
  /** 首次记录时间（Unix 毫秒）。 */
  created_at: number;
  /** 最后一次改成与自动结果不同内容的时间（Unix 毫秒）；未修正时为空。 */
  corrected_at: number | null;
  /** 听写时的前台进程名；未知时为空串。 */
  executable: string;
  raw_text: string;
  polished_text: string;
  delivered_text: string;
  final_text: string;
}
export interface VoiceCorrectionSuggestion {
  from: string;
  to: string;
  /** 英文词等纯 ASCII 原词建议启用完整词匹配。 */
  word_boundary: boolean;
  /** 可另行勾选加入个人词典的短术语；仅为建议。 */
  vocabulary: string | null;
}
export const loadVoiceSettings = (): Promise<VoiceSettings> =>
  wrapSpecta(spectaCommands.voiceInputSettings()) as Promise<VoiceSettings>;
export const saveVoiceSettings = (settings: VoiceSettings) =>
  wrapSpectaVoid(spectaCommands.voiceInputSaveSettings(settings));
export const getVoiceStatus = (): Promise<VoiceStatus> =>
  wrapSpecta(spectaCommands.voiceInputStatus()) as Promise<VoiceStatus>;
export const cancelVoiceInput = () => wrapSpectaVoid(spectaCommands.voiceInputCancel());
export const getVoiceDevices = (): Promise<VoiceDevice[]> =>
  wrapSpecta(spectaCommands.voiceInputDevices()) as Promise<VoiceDevice[]>;
export const getVoiceProviderStatus = (): Promise<VoiceProviderStatus> =>
  wrapSpecta(spectaCommands.voiceInputProviderStatus()) as Promise<VoiceProviderStatus>;
export const listVoiceHistory = (): Promise<VoiceHistoryEntry[]> =>
  wrapSpecta(spectaCommands.voiceHistoryList()) as Promise<VoiceHistoryEntry[]>;
export const correctVoiceHistory = (id: string, finalText: string): Promise<VoiceHistoryEntry> =>
  wrapSpecta(spectaCommands.voiceHistoryCorrect(id, finalText)) as Promise<VoiceHistoryEntry>;
export const deleteVoiceHistory = (id: string) => wrapSpectaVoid(spectaCommands.voiceHistoryDelete(id));
export const clearVoiceHistory = () => wrapSpectaVoid(spectaCommands.voiceHistoryClear());
export const getVoiceCorrectionSuggestions = (id: string): Promise<VoiceCorrectionSuggestion[]> =>
  wrapSpecta(spectaCommands.voiceHistorySuggestions(id)) as Promise<VoiceCorrectionSuggestion[]>;

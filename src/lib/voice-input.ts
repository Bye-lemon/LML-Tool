import { invoke } from "@tauri-apps/api/core";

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
  language: string | null;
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
export const loadVoiceSettings = () => invoke<VoiceSettings>("voice_input_settings");
export const saveVoiceSettings = (settings: VoiceSettings) => invoke<void>("voice_input_save_settings", { settings });
export const getVoiceStatus = () => invoke<VoiceStatus>("voice_input_status");
export const cancelVoiceInput = () => invoke<void>("voice_input_cancel");
export const getVoiceDevices = () => invoke<VoiceDevice[]>("voice_input_devices");

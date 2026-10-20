/** Non-sensitive UI preferences. Keep existing keys for installed users. */
const CHAT_VOICE_KEY = "lml-tool.chat-voice.v1";
const SAVED_VOICES_KEY = "lml-tool.minimax.voices.v1";

export interface ChatVoiceSettings {
  voice: string;
  speed: number;
}
export type SavedVoice = { id: string; name: string; source: "official" | "custom" };
export const validVoiceId = (id: string) => !!id && id.length <= 256 && !/\s/.test(id);

function voiceSettings(value: unknown): ChatVoiceSettings | null {
  if (!value || typeof value !== "object") return null;
  const saved = value as Record<string, unknown>;
  if (typeof saved.voice !== "string" || saved.voice.length > 256) return null;
  const speed = Number(saved.speed);
  return Number.isFinite(speed) && speed >= 0.5 && speed <= 2 ? { voice: saved.voice, speed } : null;
}

export function loadChatVoiceSettings(): ChatVoiceSettings {
  try {
    const saved = voiceSettings(JSON.parse(localStorage.getItem(CHAT_VOICE_KEY) ?? "null"));
    if (saved) return saved;
  } catch {
    /* Invalid or inaccessible data does not disable speech. */
  }
  return { voice: "female-shaonv", speed: 1 };
}

export function saveChatVoiceSettings(settings: ChatVoiceSettings): boolean {
  if (!voiceSettings(settings)) return false;
  try {
    localStorage.setItem(CHAT_VOICE_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}

function validVoices(value: unknown): value is SavedVoice[] {
  return (
    Array.isArray(value) &&
    value.every(
      (voice) =>
        voice &&
        typeof voice.id === "string" &&
        validVoiceId(voice.id) &&
        typeof voice.name === "string" &&
        ["official", "custom"].includes(voice.source),
    )
  );
}

export function loadSavedVoices(): { items: SavedVoice[]; error: string } {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(SAVED_VOICES_KEY) ?? "[]");
    if (!validVoices(value)) throw new Error("Invalid saved voices");
    return { items: value, error: "" };
  } catch {
    return { items: [], error: "无法读取已保存音色，请检查应用存储权限或数据。" };
  }
}

export function saveSavedVoices(items: SavedVoice[]): boolean {
  if (!validVoices(items)) return false;
  try {
    localStorage.setItem(SAVED_VOICES_KEY, JSON.stringify(items));
    return true;
  } catch {
    return false;
  }
}

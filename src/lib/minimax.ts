import { invokeCommand } from "@/lib/command-error";
import { isTauriRuntime } from "@/lib/tools";

export interface MiniMaxStatus {
  version: string;
  authenticated: boolean;
  method: string | null;
  account: string | null;
  quota: Record<string, unknown> | null;
  quotaError: string | null;
}
export interface SpeechResult {
  base64: string;
  format: string;
}
// The provider's count field is ambiguous; verify it against the remaining
// percentage before labelling a count as used or remaining.
export function quotaCounts(raw: unknown, total: unknown, percent: unknown) {
  if (
    typeof raw !== "number" ||
    typeof total !== "number" ||
    typeof percent !== "number" ||
    !Number.isFinite(raw) ||
    !Number.isFinite(total) ||
    !Number.isFinite(percent) ||
    total <= 0 ||
    raw < 0 ||
    raw > total ||
    percent < 0 ||
    percent > 100
  )
    return null;
  const asRemaining = (raw / total) * 100;
  const asUsed = ((total - raw) / total) * 100;
  if (Math.min(Math.abs(asRemaining - percent), Math.abs(asUsed - percent)) > 1) return null;
  const remaining = Math.abs(asRemaining - percent) <= Math.abs(asUsed - percent) ? raw : total - raw;
  return { used: total - remaining, remaining };
}
function desktop() {
  if (!isTauriRuntime()) throw new Error("请在 Windows 桌面应用中使用 MiniMax 工作台。");
}
export const minimaxStatus = () => {
  desktop();
  return invokeCommand<MiniMaxStatus>("minimax_status");
};
export const minimaxVoices = () => {
  desktop();
  return invokeCommand<string[]>("minimax_voices");
};
async function audioRequest<T>(command: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  if (!signal) return invokeCommand<T>(command, { input });
  const requestId = await invokeCommand<string>("minimax_audio_prepare");
  let cancellation: Promise<unknown> | undefined;
  const cancel = () => {
    cancellation ??= invokeCommand("minimax_audio_cancel", { requestId });
    void cancellation.catch(() => undefined);
  };
  signal.addEventListener("abort", cancel, { once: true });
  if (signal.aborted) cancel();
  try {
    const result = await invokeCommand<T>(command, { input: { ...input, requestId } });
    await cancellation;
    if (signal.aborted) throw new Error("音频任务已停止。");
    return result;
  } catch (error) {
    try {
      await cancellation;
    } catch (cancelError) {
      throw new Error(`停止音频请求失败：${cancelError instanceof Error ? cancelError.message : String(cancelError)}`);
    }
    throw error;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
export const minimaxSynthesize = (
  input: { text: string; voice: string; speed: number; format: string },
  signal?: AbortSignal,
) => {
  desktop();
  return audioRequest<SpeechResult>("minimax_synthesize", input, signal);
};
export async function minimaxTranscribe(file: File, language: string, format: string, signal?: AbortSignal) {
  desktop();
  if (!file.size || file.size > 50 * 1024 * 1024) throw new Error("音频必须非空且不超过 50 MB。");
  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("读取音频失败。"));
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.readAsDataURL(file);
  });
  if (signal?.aborted) throw new Error("音频任务已停止。");
  return audioRequest<string>("minimax_transcribe", { name: file.name, base64, language, format }, signal);
}
export function speechBlob(result: SpeechResult) {
  const decoded = atob(result.base64);
  const bytes = Uint8Array.from(decoded, (character) => character.charCodeAt(0));
  return new Blob([bytes], { type: result.format === "mp3" ? "audio/mpeg" : `audio/${result.format}` });
}

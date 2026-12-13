import { createStore, useSelector } from "@tanstack/react-store";
import { cancelTokenizerLoad, loadTokenizer, type TokenizerDownloadProgress } from "@/lib/tauri-commands";
import type { TokenizerInfo, TokenizerSource } from "@/types/nlp";

interface DownloadState {
  model: string;
  source: TokenizerSource | null;
  busy: boolean;
  info: TokenizerInfo | null;
  error: string;
  cancelled: boolean;
  progress: TokenizerDownloadProgress | null;
}
const downloadStore = createStore<DownloadState>({
  model: "",
  source: null,
  busy: false,
  info: null,
  error: "",
  cancelled: false,
  progress: null,
});
function publish(update: Partial<DownloadState>) {
  downloadStore.setState((previous) => ({ ...previous, ...update }));
}
export function useNlpDownload() {
  return useSelector(downloadStore, (state) => state);
}

/** Module-owned task: route unmounts only unsubscribe views, never cancel work. */
export async function startNlpDownload(model: string, source: TokenizerSource) {
  if (downloadStore.get().busy || !model.trim()) return;
  publish({
    model,
    source,
    busy: true,
    info: null,
    error: "",
    cancelled: false,
    progress: { model, source, phase: "waiting", downloaded: 0, total: null, detail: "" },
  });
  let finished = false;
  try {
    const info = await loadTokenizer(model, source, (progress) => {
      if (!finished && progress.source === source) publish({ progress });
    });
    publish({ info, model: info.model });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    // 用户主动取消不算失败：卡片上写「已取消」，不弹红色错误。
    if (downloadStore.get().cancelled || message.includes("已取消")) {
      publish({ cancelled: true, error: "" });
    } else {
      publish({ error: message });
    }
  } finally {
    finished = true;
    publish({ busy: false, progress: null });
  }
}

export async function cancelNlpDownload() {
  const state = downloadStore.get();
  if (!state.busy || !state.progress || state.progress.phase === "cancelling") return;
  const accepted = await cancelTokenizerLoad();
  if (!accepted) return;
  publish({ cancelled: true, progress: { ...state.progress, phase: "cancelling" } });
}

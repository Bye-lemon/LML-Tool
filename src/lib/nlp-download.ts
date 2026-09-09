import { useSyncExternalStore } from "react";
import { loadTokenizer, type TokenizerDownloadProgress } from "@/lib/tauri-commands";
import type { TokenizerInfo, TokenizerSource } from "@/types/nlp";

interface DownloadState {
  model: string;
  source: TokenizerSource | null;
  busy: boolean;
  info: TokenizerInfo | null;
  error: string;
  progress: TokenizerDownloadProgress | null;
}
let state: DownloadState = { model: "", source: null, busy: false, info: null, error: "", progress: null };
const listeners = new Set<() => void>();
function publish(update: Partial<DownloadState>) {
  state = { ...state, ...update };
  listeners.forEach((listener) => listener());
}
const snapshot = () => state;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export function useNlpDownload() {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** Module-owned task: route unmounts only unsubscribe views, never cancel work. */
export async function startNlpDownload(model: string, source: TokenizerSource) {
  if (state.busy || !model.trim()) return;
  publish({
    model,
    source,
    busy: true,
    info: null,
    error: "",
    progress: { model, source, phase: "waiting", downloaded: 0, total: null, detail: "" },
  });
  let finished = false;
  try {
    const info = await loadTokenizer(model, source, (progress) => {
      if (!finished && progress.source === source) publish({ progress });
    });
    publish({ info, model: info.model });
  } catch (e) {
    publish({ error: e instanceof Error ? e.message : String(e) });
  } finally {
    finished = true;
    publish({ busy: false, progress: null });
  }
}

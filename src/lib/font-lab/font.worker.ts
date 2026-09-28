import { inspectFont, layoutFonts, loadFont, type LoadedFont } from "./engine";
import type { FontSlot, WorkerRequest } from "./types";

const fonts: Partial<Record<FontSlot, LoadedFont>> = {};
self.onmessage = (event: MessageEvent<WorkerRequest & { id: number }>) => {
  const request = event.data;
  try {
    let value;
    if (request.type === "load") {
      const loaded = loadFont(request.buffer, request.name, request.faceIndex);
      fonts[request.slot] = loaded; // commit only after successful validation
      value = loaded.info;
    } else if (request.type === "select") {
      const loaded = fonts[request.slot];
      if (!loaded) throw new Error("请先载入字体");
      const info = inspectFont(loaded.fonts, request.index, loaded.info.fileName, loaded.info.fileSize);
      loaded.info = info;
      loaded.font = loaded.fonts[request.index];
      value = info;
    } else {
      if (!fonts.cjk || !fonts.latin) throw new Error("请载入 CJK 和西文字体后开始混排");
      value = layoutFonts({ cjk: fonts.cjk, latin: fonts.latin }, request.params);
    }
    self.postMessage({ id: request.id, value });
  } catch (error) {
    self.postMessage({ id: request.id, error: error instanceof Error ? error.message : String(error) });
  }
};

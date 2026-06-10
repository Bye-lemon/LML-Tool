import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "./meta.js";

export const DEFAULT_WEBSTACK_MIRROR_URL =
  "https://raw.githubusercontent.com/Bye-lemon/Navi/main/exampleSite/data/webstack.yml";

let webstackMirrorSyncIntervalId = null;
/** 在线导航图标前端缓存：url -> data/blob/http src */
const webstackLogoSrcCache = new Map();
/** 正在加载中的图标请求去重：url -> Promise<string> */
const webstackLogoInFlight = new Map();
/** 短时失败退避，避免每次切页都重复请求失败地址：url -> retryAt(ms) */
const webstackLogoRetryAt = new Map();

export function clearWebstackMirrorSyncTimer() {
  if (webstackMirrorSyncIntervalId != null) {
    clearInterval(webstackMirrorSyncIntervalId);
    webstackMirrorSyncIntervalId = null;
  }
}

export const LML_WEBSTACK_MIRROR_UPDATED = "lml-webstack-mirror-updated";

let refreshWebstackMirrorView = null;

export function getRefreshWebstackMirrorView() {
  return refreshWebstackMirrorView;
}

export function setRefreshWebstackMirrorView(fn) {
  refreshWebstackMirrorView = fn;
}

export function assignWebstackMirrorSyncInterval(id) {
  webstackMirrorSyncIntervalId = id;
}

export function scheduleMirrorLogoHydration(root) {
  if (!root) return;
  if (!root.querySelector(".nav-mirror-logo-slot[data-logo-url]")) return;
  const run = () => {
    runMirrorLogoHydration(root).catch(() => {});
  };
  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(run, { timeout: 1500 });
  } else {
    setTimeout(run, 32);
  }
}

async function runMirrorLogoHydration(root) {
  const slots = [...root.querySelectorAll(".nav-mirror-logo-slot[data-logo-url]")];
  if (!slots.length) return;
  const byUrl = new Map();
  for (const slot of slots) {
    const u = slot.getAttribute("data-logo-url");
    if (!u) continue;
    if (!byUrl.has(u)) byUrl.set(u, []);
    byUrl.get(u).push(slot);
  }
  const urls = [...byUrl.keys()];
  const nWorkers = Math.min(4, Math.max(1, urls.length));
  let next = 0;

  function applyLogoToSlots(list, src) {
    for (const slot of list) {
      if (!slot.isConnected) continue;
      const existing = slot.querySelector(".nav-mirror-card-logo");
      if (existing) {
        if (existing.getAttribute("src") !== src) existing.setAttribute("src", src);
        continue;
      }
      const fb = slot.querySelector(".nav-mirror-card-logo-fallback");
      const img = document.createElement("img");
      img.className = "nav-mirror-card-logo";
      img.alt = "";
      img.width = 40;
      img.height = 40;
      img.decoding = "async";
      if (!isTauriRuntime()) img.referrerPolicy = "no-referrer";
      img.src = src;
      if (fb) fb.replaceWith(img);
      else slot.insertBefore(img, slot.firstChild);
    }
  }

  async function resolveLogoSrc(url) {
    const cached = webstackLogoSrcCache.get(url);
    if (cached) return cached;

    const now = Date.now();
    const retryAt = webstackLogoRetryAt.get(url) || 0;
    if (retryAt > now) throw new Error("logo backoff");

    const inFlight = webstackLogoInFlight.get(url);
    if (inFlight) return await inFlight;

    const p = (async () => {
      if (isTauriRuntime()) {
        return await invoke("cache_webstack_logo", { url });
      }
      return url;
    })();
    webstackLogoInFlight.set(url, p);
    try {
      const src = await p;
      if (typeof src === "string" && src) {
        webstackLogoSrcCache.set(url, src);
        webstackLogoRetryAt.delete(url);
      }
      return src;
    } catch (e) {
      webstackLogoRetryAt.set(url, Date.now() + 2 * 60 * 1000);
      throw e;
    } finally {
      webstackLogoInFlight.delete(url);
    }
  }

  // 先同步命中缓存，切页返回时可立即显示
  for (const url of urls) {
    const src = webstackLogoSrcCache.get(url);
    if (src) applyLogoToSlots(byUrl.get(url) || [], src);
  }

  async function worker() {
    for (;;) {
      const idx = next;
      next += 1;
      if (idx >= urls.length) break;
      const url = urls[idx];
      const list = byUrl.get(url) || [];
      try {
        const src = await resolveLogoSrc(url);
        if (src) applyLogoToSlots(list, src);
      } catch {
        /* 保留占位，不阻塞导航 */
      }
    }
  }

  await Promise.all(Array.from({ length: nWorkers }, () => worker()));
}

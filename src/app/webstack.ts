import { cacheWebstackLogo } from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";

export const DEFAULT_WEBSTACK_MIRROR_URL =
  "https://raw.githubusercontent.com/Bye-lemon/Navi/main/exampleSite/data/webstack.yml";

let webstackMirrorSyncIntervalId: ReturnType<typeof setInterval> | null = null;
const webstackLogoSrcCache = new Map<string, string>();
const webstackLogoInFlight = new Map<string, Promise<string>>();
const webstackLogoRetryAt = new Map<string, number>();

export function clearWebstackMirrorSyncTimer(): void {
  if (webstackMirrorSyncIntervalId != null) {
    clearInterval(webstackMirrorSyncIntervalId);
    webstackMirrorSyncIntervalId = null;
  }
}

export const LML_WEBSTACK_MIRROR_UPDATED = "lml-webstack-mirror-updated";

let refreshWebstackMirrorView: (() => void) | null = null;

export function getRefreshWebstackMirrorView(): (() => void) | null {
  return refreshWebstackMirrorView;
}

export function setRefreshWebstackMirrorView(fn: (() => void) | null): void {
  refreshWebstackMirrorView = fn;
}

export function assignWebstackMirrorSyncInterval(id: ReturnType<typeof setInterval>): void {
  webstackMirrorSyncIntervalId = id;
}

export function scheduleMirrorLogoHydration(root: ParentNode | null): void {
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

async function runMirrorLogoHydration(root: ParentNode): Promise<void> {
  const slots = [...root.querySelectorAll(".nav-mirror-logo-slot[data-logo-url]")];
  if (!slots.length) return;
  const byUrl = new Map<string, Element[]>();
  for (const slot of slots) {
    const u = slot.getAttribute("data-logo-url");
    if (!u) continue;
    if (!byUrl.has(u)) byUrl.set(u, []);
    byUrl.get(u)!.push(slot);
  }
  const urls = [...byUrl.keys()];
  const nWorkers = Math.min(4, Math.max(1, urls.length));
  let next = 0;

  function applyLogoToSlots(list: Element[], src: string): void {
    for (const slot of list) {
      if (!(slot instanceof HTMLElement) || !slot.isConnected) continue;
      const existing = slot.querySelector(".nav-mirror-card-logo");
      if (existing instanceof HTMLImageElement) {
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

  async function resolveLogoSrc(url: string): Promise<string> {
    const cached = webstackLogoSrcCache.get(url);
    if (cached) return cached;

    const now = Date.now();
    const retryAt = webstackLogoRetryAt.get(url) || 0;
    if (retryAt > now) throw new Error("logo backoff");

    const inFlight = webstackLogoInFlight.get(url);
    if (inFlight) return inFlight;

    const p = (async () => {
      if (isTauriRuntime()) {
        return await cacheWebstackLogo(url);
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

  for (const url of urls) {
    const src = webstackLogoSrcCache.get(url);
    if (src) applyLogoToSlots(byUrl.get(url) || [], src);
  }

  async function worker(): Promise<void> {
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
        /* keep placeholder */
      }
    }
  }

  await Promise.all(Array.from({ length: nWorkers }, () => worker()));
}

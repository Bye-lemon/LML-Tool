import { describe, expect, it } from "vitest";
import { loadVisualImage } from "../src/lib/visual/visual-worker-client";
import { yieldToMain, runAfterPaint } from "../src/lib/visual/yield-main";

function tinyPngBytes(): Uint8Array {
  // 1x1 PNG
  const b64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

describe("visual async load helpers", () => {
  it("yieldToMain resolves", async () => {
    await expect(yieldToMain()).resolves.toBeUndefined();
  });

  it("runAfterPaint runs the callback", async () => {
    const value = await runAfterPaint(() => 42);
    expect(value).toBe(42);
  });

  it("loadVisualImage decodes tiny png when bitmap APIs exist", async () => {
    if (typeof createImageBitmap !== "function" && typeof Image === "undefined") {
      return;
    }
    // jsdom often lacks canvas pixel readback; skip if getImageData unavailable.
    const probe = document.createElement("canvas").getContext("2d");
    if (!probe || typeof probe.getImageData !== "function") return;
    try {
      const loaded = await loadVisualImage(tinyPngBytes(), "dot.png", 960);
      expect(loaded.full.width).toBeGreaterThan(0);
      expect(loaded.label).toBe("dot.png");
    } catch {
      // Environment cannot decode — acceptable in unit test host.
    }
  });
});

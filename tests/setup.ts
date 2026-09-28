import "@testing-library/jest-dom/vitest";
import { beforeEach } from "vitest";
import { resetVisualWorkspace } from "@/lib/visual/workspace";

beforeEach(() => resetVisualWorkspace());

// Radix measures slider thumbs and checkbox form controls with ResizeObserver.
// jsdom has no layout engine; use measured test rectangles and notify on resize.
if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class ResizeObserver {
    private targets = new Set<Element>();
    constructor(private callback: ResizeObserverCallback) {}
    private notify = () => {
      this.callback(
        Array.from(this.targets, (target) => {
          const contentRect = target.getBoundingClientRect();
          const size = [{ inlineSize: contentRect.width, blockSize: contentRect.height }];
          return { target, contentRect, borderBoxSize: size, contentBoxSize: size, devicePixelContentBoxSize: size };
        }),
        this,
      );
    };
    observe(target: Element) {
      this.targets.add(target);
      window.addEventListener("resize", this.notify);
    }
    unobserve(target: Element) {
      this.targets.delete(target);
      if (!this.targets.size) window.removeEventListener("resize", this.notify);
    }
    disconnect() {
      this.targets.clear();
      window.removeEventListener("resize", this.notify);
    }
  };
}

// jsdom does not always provide ImageData; canvas-based tools need it in unit tests.
if (typeof globalThis.ImageData === "undefined") {
  class ImageDataPolyfill {
    data: Uint8ClampedArray;
    width: number;
    height: number;
    colorSpace = "srgb";
    constructor(dataOrWidth: Uint8ClampedArray | number, widthOrHeight?: number, height?: number) {
      if (typeof dataOrWidth === "number") {
        this.width = dataOrWidth;
        this.height = widthOrHeight ?? 0;
        this.data = new Uint8ClampedArray(this.width * this.height * 4);
      } else {
        this.data = dataOrWidth;
        this.width = widthOrHeight ?? 0;
        this.height = height ?? this.data.length / 4 / this.width;
      }
    }
  }
  (globalThis as unknown as { ImageData: typeof ImageData }).ImageData =
    ImageDataPolyfill as unknown as typeof ImageData;
}

// Pointer capture and scrolling are browser APIs used by Radix Select.
if (typeof HTMLElement !== "undefined") {
  if (!HTMLElement.prototype.hasPointerCapture) HTMLElement.prototype.hasPointerCapture = () => false;
  if (!HTMLElement.prototype.setPointerCapture) HTMLElement.prototype.setPointerCapture = () => {};
  if (!HTMLElement.prototype.releasePointerCapture) HTMLElement.prototype.releasePointerCapture = () => {};
  if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = () => {};
}

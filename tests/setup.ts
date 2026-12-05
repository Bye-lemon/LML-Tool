import "@testing-library/jest-dom/vitest";
import { beforeEach } from "vitest";
import { resetVisualWorkspace } from "@/lib/visual/workspace";
import { webcrypto } from "node:crypto";
import {
  DecompressionStream as NodeDecompressionStream,
  ReadableStream as NodeReadableStream,
  TransformStream as NodeTransformStream,
} from "node:stream/web";

beforeEach(() => resetVisualWorkspace());

if (typeof document !== "undefined" && typeof document.elementFromPoint !== "function") {
  document.elementFromPoint = () => null;
}

if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: webcrypto });
}

if (!globalThis.DecompressionStream) {
  globalThis.DecompressionStream = NodeDecompressionStream as unknown as typeof globalThis.DecompressionStream;
}
if (!globalThis.ReadableStream) {
  globalThis.ReadableStream = NodeReadableStream as unknown as typeof globalThis.ReadableStream;
}
if (!globalThis.TransformStream) {
  globalThis.TransformStream = NodeTransformStream as unknown as typeof globalThis.TransformStream;
}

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

// UI SDK popups use the browser top layer. jsdom has no popover API, so keep
// the open state on the element and let the parts render normally.
if (typeof HTMLElement !== "undefined") {
  const proto = HTMLElement.prototype as unknown as {
    showPopover?: () => void;
    hidePopover?: () => void;
    togglePopover?: (force?: boolean) => boolean;
  };
  if (!proto.showPopover) {
    proto.showPopover = function (this: HTMLElement) {
      this.setAttribute("data-popover-open", "");
      this.style.display = "block";
    };
  }
  if (!proto.hidePopover) {
    proto.hidePopover = function (this: HTMLElement) {
      this.removeAttribute("data-popover-open");
      this.style.removeProperty("display");
    };
  }
  if (!proto.togglePopover) {
    proto.togglePopover = function (this: HTMLElement, force?: boolean) {
      const next = force ?? !this.hasAttribute("data-popover-open");
      if (next) this.setAttribute("data-popover-open", "");
      else this.removeAttribute("data-popover-open");
      this.style.display = next ? "block" : "";
      return next;
    };
  }
}

if (typeof CSS === "undefined") {
  (globalThis as unknown as { CSS: { supports: () => boolean } }).CSS = { supports: () => false };
} else if (typeof CSS.supports !== "function") {
  (CSS as unknown as { supports: () => boolean }).supports = () => false;
}

if (typeof Element !== "undefined" && !Element.prototype.checkVisibility) {
  Element.prototype.checkVisibility = () => true;
}

if (typeof performance !== "undefined" && !performance.getEntriesByType) {
  performance.getEntriesByType = () => [];
}

if (typeof Element !== "undefined" && !Element.prototype.getAnimations) {
  Element.prototype.getAnimations = () => [];
}

// jsdom stores `inert` as an expando. Mirror it to aria-hidden so Testing
// Library treats the page behind a UI SDK modal the way a browser does.
if (typeof HTMLElement !== "undefined") {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "inert");
  if (!descriptor || !descriptor.set) {
    Object.defineProperty(HTMLElement.prototype, "inert", {
      configurable: true,
      get(this: HTMLElement) {
        return this.hasAttribute("inert");
      },
      set(this: HTMLElement, value: boolean) {
        if (value) {
          this.setAttribute("inert", "");
          this.setAttribute("aria-hidden", "true");
        } else {
          this.removeAttribute("inert");
          this.removeAttribute("aria-hidden");
        }
      },
    });
  }
}

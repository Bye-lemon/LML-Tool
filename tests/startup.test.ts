import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const source = readFileSync("public/startup.js", "utf8");
const run = new Function("document", "localStorage", "performance", "matchMedia", "setTimeout", "clearTimeout", source);
let startupDocument: Document;
const timing = { mark: vi.fn(), measure: vi.fn() };

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  localStorage.clear();
  startupDocument = document.implementation.createHTMLDocument();
  startupDocument.body.innerHTML =
    '<div id="startup"><div id="startup-logs"></div><a id="startup-recovery" hidden>重新加载</a></div><div id="app" inert></div>';
});
afterEach(() => vi.useRealTimers());

function boot(reducedMotion = false) {
  run(
    startupDocument,
    localStorage,
    timing,
    (query: string) => ({ matches: query.includes("reduced-motion") && reducedMotion }),
    setTimeout,
    clearTimeout,
  );
}

it("uses the saved theme before React and keeps the app inert while loading", () => {
  localStorage.setItem("lml-tool-theme", "light");
  boot();
  expect(startupDocument.documentElement.classList.contains("dark")).toBe(false);
  expect(startupDocument.documentElement.style.colorScheme).toBe("light");
  expect(startupDocument.getElementById("app")?.hasAttribute("inert")).toBe(true);
});

it("shows actual stage events once and exits without waiting for the handwriting animation", () => {
  boot();
  for (const message of ["模块就绪", "模块就绪", "加载导航"]) {
    startupDocument.dispatchEvent(new CustomEvent("lml-startup-stage", { detail: message }));
  }
  expect(startupDocument.querySelectorAll(".startup__line")).toHaveLength(2);
  startupDocument.dispatchEvent(new Event("lml-startup-ready"));
  expect(startupDocument.getElementById("app")?.hasAttribute("inert")).toBe(false);
  vi.advanceTimersByTime(180);
  expect(startupDocument.getElementById("startup")).toBeNull();
  expect(timing.measure).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it("offers recovery for a stalled import and releases the overlay when the route fails", () => {
  boot();
  vi.advanceTimersByTime(15000);
  expect(startupDocument.getElementById("startup-recovery")?.hasAttribute("hidden")).toBe(false);
  startupDocument.dispatchEvent(new Event("lml-startup-error"));
  expect(startupDocument.getElementById("startup-logs")?.textContent).toContain("界面加载失败");
  vi.advanceTimersByTime(180);
  expect(startupDocument.getElementById("startup")).toBeNull();
  expect(startupDocument.getElementById("app")?.hasAttribute("inert")).toBe(false);
});

it("respects reduced motion and ignores repeated completion", () => {
  boot(true);
  startupDocument.dispatchEvent(new Event("lml-startup-ready"));
  startupDocument.dispatchEvent(new Event("lml-startup-ready"));
  vi.advanceTimersByTime(0);
  expect(startupDocument.getElementById("startup")).toBeNull();
  expect(timing.measure).toHaveBeenCalledTimes(1);
});

import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MicaBackdrop } from "@/components/layout/MicaBackdrop";

const state = vi.hoisted(() => ({ theme: "dark", desktop: true, apply: vi.fn() }));
vi.mock("@/components/theme-provider", () => ({ useTheme: () => ({ resolvedTheme: state.theme }) }));
vi.mock("@/lib/tools-constants", () => ({ isTauriRuntime: () => state.desktop }));
vi.mock("@/lib/tauri-commands", () => ({ setWindowBackdrop: state.apply }));

let contrast: EventTarget & { matches: boolean };
const active = () => document.documentElement.dataset.windowBackdrop;

beforeEach(() => {
  state.theme = "dark";
  state.desktop = true;
  state.apply.mockReset().mockResolvedValue(true);
  contrast = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => contrast),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete document.documentElement.dataset.windowBackdrop;
});

it("keeps the shell opaque until native activation succeeds and removes transparency on unmount", async () => {
  let finish!: (active: boolean) => void;
  state.apply.mockImplementationOnce(() => new Promise<boolean>((resolve) => (finish = resolve)));
  const view = render(<MicaBackdrop />);
  await waitFor(() => expect(state.apply).toHaveBeenCalledWith(true, true));
  expect(active()).toBeUndefined();
  await act(async () => finish(true));
  expect(active()).toBe("mica");
  view.unmount();
  expect(active()).toBeUndefined();
});

it("does not call native APIs in browser preview", async () => {
  state.desktop = false;
  render(<MicaBackdrop />);
  await act(async () => {});
  expect(state.apply).not.toHaveBeenCalled();
  expect(active()).toBeUndefined();
});

it("falls back for unsupported systems and native errors", async () => {
  state.apply.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error("DWM unavailable"));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  render(<MicaBackdrop />);
  await waitFor(() => expect(state.apply).toHaveBeenCalledTimes(1));
  expect(active()).toBeUndefined();
  act(() => window.dispatchEvent(new Event("focus")));
  await waitFor(() => expect(console.warn).toHaveBeenCalled());
  expect(active()).toBeUndefined();
});

it("immediately becomes opaque in high contrast and can restore Mica", async () => {
  render(<MicaBackdrop />);
  await waitFor(() => expect(active()).toBe("mica"));
  state.apply.mockResolvedValueOnce(false);
  act(() => {
    contrast.matches = true;
    contrast.dispatchEvent(new Event("change"));
  });
  expect(active()).toBeUndefined();
  await waitFor(() => expect(state.apply).toHaveBeenLastCalledWith(true, false));
  act(() => {
    contrast.matches = false;
    contrast.dispatchEvent(new Event("change"));
  });
  await waitFor(() => expect(active()).toBe("mica"));
});

it("serializes theme changes and ignores results from an obsolete theme", async () => {
  let finish!: (active: boolean) => void;
  state.apply.mockImplementationOnce(() => new Promise<boolean>((resolve) => (finish = resolve)));
  const view = render(<MicaBackdrop />);
  await waitFor(() => expect(state.apply).toHaveBeenCalledTimes(1));
  state.theme = "light";
  view.rerender(<MicaBackdrop />);
  expect(state.apply).toHaveBeenCalledTimes(1);
  state.apply.mockResolvedValueOnce(false);
  await act(async () => finish(true));
  await waitFor(() => expect(state.apply).toHaveBeenLastCalledWith(false, true));
  expect(active()).toBeUndefined();
});

it("rechecks Windows transparency preferences after returning from Settings", async () => {
  render(<MicaBackdrop />);
  await waitFor(() => expect(active()).toBe("mica"));
  state.apply.mockResolvedValueOnce(false);
  act(() => window.dispatchEvent(new Event("focus")));
  await waitFor(() => expect(active()).toBeUndefined());
});

it("disables native material when reduced transparency changes independently of contrast", async () => {
  const reduced = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => (query.includes("reduced-transparency") ? reduced : contrast)),
  );
  state.apply.mockImplementation((_dark: boolean, enabled: boolean) => Promise.resolve(enabled));
  render(<MicaBackdrop />);
  await waitFor(() => expect(active()).toBe("mica"));
  act(() => {
    reduced.matches = true;
    reduced.dispatchEvent(new Event("change"));
  });
  expect(active()).toBeUndefined();
  await waitFor(() => expect(state.apply).toHaveBeenLastCalledWith(true, false));
  act(() => {
    reduced.matches = false;
    reduced.dispatchEvent(new Event("change"));
  });
  await waitFor(() => expect(active()).toBe("mica"));
});

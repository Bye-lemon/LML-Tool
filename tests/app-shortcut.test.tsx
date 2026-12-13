import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { HotkeysProvider, findAppHotkeyConflicts } from "@tanstack/react-hotkeys";
import type { PropsWithChildren } from "react";
import { useAppShortcut } from "@/hooks/useAppShortcut";
import { APP_HOTKEYS } from "@/lib/shortcuts";

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});
function press(target: EventTarget = document, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", {
    key: "k",
    code: "KeyK",
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

it("registers app declarations through the production provider", () => {
  const callback = vi.fn();
  renderHook(() => useAppShortcut("command", callback), {
    wrapper: ({ children }: PropsWithChildren) => (
      <HotkeysProvider appHotkeys={APP_HOTKEYS}>{children}</HotkeysProvider>
    ),
  });
  press();
  expect(callback).toHaveBeenCalledTimes(1);
});

it("uses the current callback and releases registration on unmount", () => {
  const first = vi.fn(),
    second = vi.fn();
  const view = renderHook(({ callback }) => useAppShortcut("command", callback), { initialProps: { callback: first } });
  press();
  expect(first).toHaveBeenCalledTimes(1);
  view.rerender({ callback: second });
  press();
  expect(second).toHaveBeenCalledTimes(1);
  view.unmount();
  press();
  expect(second).toHaveBeenCalledTimes(1);
});

it("ignores composing, repeated, consumed and disabled commands", () => {
  const callback = vi.fn();
  const view = renderHook(({ enabled }) => useAppShortcut("command", callback, { enabled }), {
    initialProps: { enabled: true },
  });
  press(document, { isComposing: true });
  press(document, { repeat: true });
  const consumed = new KeyboardEvent("keydown", { key: "k", code: "KeyK", ctrlKey: true, cancelable: true });
  consumed.preventDefault();
  act(() => {
    document.dispatchEvent(consumed);
  });
  view.rerender({ enabled: false });
  press();
  expect(callback).not.toHaveBeenCalled();
});

it("allows input shortcuts only when opted in, and suspends commands behind overlays", () => {
  const callback = vi.fn();
  const view = renderHook(({ allowInputs }) => useAppShortcut("command", callback, { allowInputs }), {
    initialProps: { allowInputs: false },
  });
  const input = document.createElement("input");
  document.body.append(input);
  input.focus();
  press(input);
  expect(callback).not.toHaveBeenCalled();
  view.rerender({ allowInputs: true });
  press(input);
  expect(callback).toHaveBeenCalledTimes(1);
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  document.body.append(dialog);
  expect(press(input).defaultPrevented).toBe(false);
  expect(callback).toHaveBeenCalledTimes(1);
  dialog.hidden = true;
  press(input);
  expect(callback).toHaveBeenCalledTimes(2);
});

it("does not suppress a native command until the action claims it", () => {
  const callback = vi.fn();
  renderHook(() => useAppShortcut("command", callback));
  expect(press().defaultPrevented).toBe(false);
  expect(callback).toHaveBeenCalledTimes(1);
});

it("declares no colliding app hotkeys on any platform", () => {
  expect(findAppHotkeyConflicts(APP_HOTKEYS)).toEqual([]);
});

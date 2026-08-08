import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KeyboardShortcutsHelp, useKeyboardShortcuts } from "../src/hooks/useKeyboardShortcuts";
import { KEYBOARD_SHORTCUTS } from "../src/lib/shortcuts";

/** react-hotkeys-hook matches on KeyboardEvent.code (see library global keydown tracker). */
function fireKey(code: string, init: Partial<KeyboardEventInit> = {}) {
  document.dispatchEvent(
    new KeyboardEvent("keydown", {
      code,
      bubbles: true,
      cancelable: true,
      ...init,
    }),
  );
}

function setupShortcuts(overrides: Partial<Parameters<typeof useKeyboardShortcuts>[0]> = {}) {
  const handlers = {
    onToggleSidebar: vi.fn(),
    onOpenSettings: vi.fn(),
    onNavigateTool: vi.fn(),
    onFocusHomeSearch: vi.fn(),
    onOpenCommandPalette: vi.fn(),
    routePath: "/home",
    ...overrides,
  };
  const hook = renderHook(() => useKeyboardShortcuts(handlers));
  return { handlers, ...hook };
}

describe("useKeyboardShortcuts", () => {
  afterEach(() => cleanup());

  it("opens command palette with Ctrl+K", () => {
    const { handlers } = setupShortcuts();
    act(() => fireKey("KeyK", { key: "k", ctrlKey: true }));
    expect(handlers.onOpenCommandPalette).toHaveBeenCalledTimes(1);
  });

  it("opens settings with Ctrl+,", () => {
    const { handlers } = setupShortcuts();
    act(() => fireKey("Comma", { key: ",", ctrlKey: true }));
    expect(handlers.onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("toggles sidebar with Ctrl+B", () => {
    const { handlers } = setupShortcuts();
    act(() => fireKey("KeyB", { key: "b", ctrlKey: true }));
    expect(handlers.onToggleSidebar).toHaveBeenCalledTimes(1);
  });

  it("navigates tools with Alt+digit", () => {
    const { handlers } = setupShortcuts();
    act(() => fireKey("Digit1", { key: "1", altKey: true }));
    expect(handlers.onNavigateTool).toHaveBeenCalledWith("/ec2");
    act(() => fireKey("KeyH", { key: "h", altKey: true }));
    expect(handlers.onNavigateTool).toHaveBeenCalledWith("/home");
  });

  it("toggles help with ?", () => {
    const { result } = setupShortcuts();
    act(() => fireKey("Slash", { key: "?", shiftKey: true }));
    expect(result.current.helpOpen).toBe(true);
    act(() => fireKey("Slash", { key: "?", shiftKey: true }));
    expect(result.current.helpOpen).toBe(false);
  });

  it("toggles help with Ctrl+/", () => {
    const { result } = setupShortcuts();
    act(() => fireKey("Slash", { key: "/", ctrlKey: true }));
    expect(result.current.helpOpen).toBe(true);
    act(() => fireKey("Slash", { key: "/", ctrlKey: true }));
    expect(result.current.helpOpen).toBe(false);
  });

  it("does not double-toggle when Ctrl+Shift+/ matches both help bindings", () => {
    const { result } = setupShortcuts();
    act(() => fireKey("Slash", { key: "/", ctrlKey: true, shiftKey: true }));
    expect(result.current.helpOpen).toBe(true);
  });

  it("closes help with Escape when dialog is mounted", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<KeyboardShortcutsHelp open onOpenChange={onOpenChange} />);
    await user.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("focuses home search with / on home route", () => {
    const { handlers } = setupShortcuts({ routePath: "/home" });
    act(() => fireKey("Slash", { key: "/" }));
    expect(handlers.onFocusHomeSearch).toHaveBeenCalledTimes(1);
  });

  it("does not focus home search on non-home routes", () => {
    const { handlers } = setupShortcuts({ routePath: "/ec2" });
    act(() => fireKey("Slash", { key: "/" }));
    expect(handlers.onFocusHomeSearch).not.toHaveBeenCalled();
  });

  it("ignores shortcuts when typing in inputs", () => {
    const { handlers } = setupShortcuts({ routePath: "/home" });
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { code: "Slash", key: "/", bubbles: true, cancelable: true }));
    });
    expect(handlers.onFocusHomeSearch).not.toHaveBeenCalled();
    document.body.removeChild(input);
  });
});

describe("KeyboardShortcutsHelp", () => {
  afterEach(() => cleanup());

  it("renders all shortcuts except escape", () => {
    render(<KeyboardShortcutsHelp open onOpenChange={() => {}} />);
    const expected = KEYBOARD_SHORTCUTS.filter((s) => s.id !== "escape").length;
    expect(screen.getAllByRole("listitem")).toHaveLength(expected);
    expect(screen.getByText("键盘快捷键")).toBeInTheDocument();
  });
});

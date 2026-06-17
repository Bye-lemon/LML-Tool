import { act, render, renderHook, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { KeyboardShortcutsHelp, useKeyboardShortcuts } from "../src/hooks/useKeyboardShortcuts";
import { KEYBOARD_SHORTCUTS } from "../src/lib/shortcuts";

function fireKey(key: string, init: Partial<KeyboardEventInit> = {}) {
  window.dispatchEvent(
    new KeyboardEvent("keydown", {
      key,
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
    routePath: "/home",
    ...overrides,
  };
  const hook = renderHook(() => useKeyboardShortcuts(handlers));
  return { handlers, ...hook };
}

describe("useKeyboardShortcuts", () => {
  it("opens settings with Ctrl+,", () => {
    const { handlers } = setupShortcuts();
    act(() => fireKey(",", { ctrlKey: true }));
    expect(handlers.onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("toggles sidebar with Ctrl+B", () => {
    const { handlers } = setupShortcuts();
    act(() => fireKey("b", { ctrlKey: true }));
    expect(handlers.onToggleSidebar).toHaveBeenCalledTimes(1);
  });

  it("navigates tools with Alt+digit", () => {
    const { handlers } = setupShortcuts();
    act(() => fireKey("1", { altKey: true }));
    expect(handlers.onNavigateTool).toHaveBeenCalledWith("/ec2");
    act(() => fireKey("h", { altKey: true }));
    expect(handlers.onNavigateTool).toHaveBeenCalledWith("/home");
  });

  it("toggles help with ?", () => {
    const { result } = setupShortcuts();
    act(() => fireKey("?"));
    expect(result.current.helpOpen).toBe(true);
    act(() => fireKey("?"));
    expect(result.current.helpOpen).toBe(false);
  });

  it("toggles help with Ctrl+/", () => {
    const { result } = setupShortcuts();
    act(() => fireKey("/", { ctrlKey: true }));
    expect(result.current.helpOpen).toBe(true);
  });

  it("closes help with Escape", () => {
    const { result } = setupShortcuts();
    act(() => result.current.setHelpOpen(true));
    act(() => fireKey("Escape"));
    expect(result.current.helpOpen).toBe(false);
  });

  it("focuses home search with / on home route", () => {
    const { handlers } = setupShortcuts({ routePath: "/home" });
    act(() => fireKey("/"));
    expect(handlers.onFocusHomeSearch).toHaveBeenCalledTimes(1);
  });

  it("does not focus home search on non-home routes", () => {
    const { handlers } = setupShortcuts({ routePath: "/ec2" });
    act(() => fireKey("/"));
    expect(handlers.onFocusHomeSearch).not.toHaveBeenCalled();
  });

  it("ignores shortcuts when typing in inputs", () => {
    const { handlers } = setupShortcuts({ routePath: "/home" });
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true }));
    });
    expect(handlers.onFocusHomeSearch).not.toHaveBeenCalled();
    document.body.removeChild(input);
  });
});

describe("KeyboardShortcutsHelp", () => {
  it("renders all shortcuts except escape", () => {
    render(<KeyboardShortcutsHelp open onOpenChange={() => {}} />);
    const expected = KEYBOARD_SHORTCUTS.filter((s) => s.id !== "escape").length;
    expect(screen.getAllByRole("listitem")).toHaveLength(expected);
    expect(screen.getByText("键盘快捷键")).toBeInTheDocument();
  });
});

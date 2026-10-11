import { act, cleanup, renderHook } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { disposeHomePageAgent, ensureHomePageAgentFromSettings } from "@/app/page-agent";
import { useAppShell } from "@/hooks/useAppShell";

vi.mock("@/lib/tauri-commands", () => ({
  getLlmSettings: vi.fn(async () => ({ base_url: "https://example.com/v1", model: "test", api_key: "test" })),
}));
vi.mock("@/app/tray", () => ({ setupTray: vi.fn(async () => () => {}) }));
vi.mock("@/app/webstack", () => ({ clearWebstackMirrorSyncTimer: vi.fn(), setRefreshWebstackMirrorView: vi.fn() }));
vi.mock("@/hooks/useKeyboardShortcuts", () => ({ useKeyboardShortcuts: () => ({ shortcutsHelp: [] }) }));
vi.mock("@/hooks/useMediaQuery", () => ({ useMediaQuery: () => false }));
vi.mock("page-agent", () => ({
  PageAgent: class extends EventTarget {
    disposed = false;
    panel = { show: vi.fn(), hide: vi.fn(), dispose: vi.fn() };
    dispose() {
      this.disposed = true;
      this.dispatchEvent(new Event("dispose"));
    }
  },
}));

const modals = {
  showAlert: vi.fn(async () => {}),
  showConfirm: vi.fn(async () => false),
  showPrompt: vi.fn(async () => null),
  showEc2Detail: vi.fn(async () => {}),
};

afterEach(() => {
  cleanup();
  disposeHomePageAgent();
});

describe("页面自动化按钮状态", () => {
  function renderShell() {
    return renderHook(() => useAppShell(modals), {
      wrapper: ({ children }) => <MemoryRouter>{children}</MemoryRouter>,
    });
  }

  it("面板内部关闭后取消高亮，且再次点击可重新打开", async () => {
    const { result } = renderShell();
    await act(() => result.current.togglePageAgent());
    expect(result.current.pageAgentActive).toBe(true);
    const ready = await ensureHomePageAgentFromSettings();
    if (!ready.ok) throw new Error(ready.message);
    act(() => ready.agent.dispose?.());
    expect(result.current.pageAgentActive).toBe(false);
    await act(() => result.current.togglePageAgent());
    expect(result.current.pageAgentActive).toBe(true);
  });

  it("重复点击关闭和应用主动销毁均取消高亮", async () => {
    const { result } = renderShell();
    await act(() => result.current.togglePageAgent());
    await act(() => result.current.togglePageAgent());
    expect(result.current.pageAgentActive).toBe(false);
    await act(() => result.current.togglePageAgent());
    act(() => disposeHomePageAgent());
    expect(result.current.pageAgentActive).toBe(false);
  });

  it("应用壳重新挂载时读取当前面板状态", async () => {
    const first = renderShell();
    await act(() => first.result.current.togglePageAgent());
    first.unmount();
    const second = renderShell();
    expect(second.result.current.pageAgentActive).toBe(true);
    act(() => disposeHomePageAgent());
    expect(second.result.current.pageAgentActive).toBe(false);
  });
});

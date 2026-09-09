import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TitleBar } from "@/components/layout/TitleBar";
import { WINDOW_DOCUMENT_EVENT } from "@/lib/window-document";

const native = vi.hoisted(() => ({
  setTitle: vi.fn().mockResolvedValue(undefined),
  focus: undefined as undefined | ((event: { payload: boolean }) => void),
}));
vi.mock("@/lib/tools", () => ({ isTauriRuntime: () => true }));
vi.mock("@/components/layout/TaskCenter", () => ({ TaskCenter: () => null }));
vi.mock("@/lib/windows-native", () => ({ installWindowChrome: vi.fn(), showWindowSystemMenu: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    setTitle: native.setTitle,
    isFocused: async () => true,
    isMaximized: async () => false,
    onFocusChanged: async (callback: typeof native.focus) => {
      native.focus = callback;
      return () => {};
    },
    onResized: async () => () => {},
  }),
}));
afterEach(cleanup);
it("updates native document titles, ignores stale cleanup, and reflects focus changes", async () => {
  render(
    <MemoryRouter initialEntries={["/nlp/diff"]}>
      <TitleBar />
    </MemoryRouter>,
  );
  expect(screen.getByRole("button", { name: "应用系统菜单" })).toHaveAttribute("aria-keyshortcuts", "Alt+Space");
  const owner = Symbol();
  act(() => window.dispatchEvent(new CustomEvent(WINDOW_DOCUMENT_EVENT, { detail: { owner, name: "研究.pdf" } })));
  await waitFor(() => expect(native.setTitle).toHaveBeenLastCalledWith(expect.stringContaining("研究.pdf")));
  act(() =>
    window.dispatchEvent(
      new CustomEvent(WINDOW_DOCUMENT_EVENT, { detail: { owner: Symbol(), name: "", clear: true } }),
    ),
  );
  expect(document.title).toContain("研究.pdf");
  act(() => native.focus?.({ payload: false }));
  expect(screen.getByRole("banner")).toHaveAttribute("data-window-active", "false");
  act(() => window.dispatchEvent(new CustomEvent(WINDOW_DOCUMENT_EVENT, { detail: { owner, name: "", clear: true } })));
  await waitFor(() => expect(document.title).not.toContain("研究.pdf"));
});

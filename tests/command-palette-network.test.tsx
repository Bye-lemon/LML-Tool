import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MemoryRouter, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import { CommandPalette } from "@/components/layout/CommandPalette";

const native = vi.hoisted(() => ({
  invoke: vi.fn(() => {
    throw new Error("Native operations prohibited in tests");
  }),
}));
const commandItems = vi.hoisted(() => ({ build: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke }));
vi.mock("@/hooks/useQueries", () => ({ useNetworkBundleQuery: () => ({ data: { network: { profiles: [] } } }) }));
vi.mock("@/lib/command-items", () => ({
  buildCommandItems: commandItems.build,
}));
vi.mock("@/components/ui/command", () => {
  const Wrapper = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    CommandDialog: Wrapper,
    CommandEmpty: Wrapper,
    CommandGroup: Wrapper,
    CommandList: Wrapper,
    CommandSeparator: Wrapper,
    CommandShortcut: Wrapper,
    CommandInput: () => <input />,
    CommandItem: ({ children, onSelect }: { children: ReactNode; onSelect: () => void }) => (
      <button onClick={onSelect}>{children}</button>
    ),
  };
});
afterEach(cleanup);
beforeEach(() => {
  localStorage.clear();
  commandItems.build.mockReset();
  commandItems.build.mockReturnValue([
    { id: "network", label: "预览网络配置", group: "测试", kind: "action", actionId: "network:apply:office profile" },
  ]);
});
function Destination() {
  const location = useLocation();
  return (
    <output>
      {location.pathname}
      {location.search}
    </output>
  );
}
it("routes quick actions to the preview page without applying network changes", () => {
  const close = vi.fn();
  render(
    <MemoryRouter>
      <CommandPalette open onOpenChange={close} enabledToolIds={new Set(["net"])} />
      <Destination />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("button", { name: "预览网络配置" }));
  expect(screen.getByRole("status")).toHaveTextContent("/net/interface?profile=office%20profile");
  expect(close).toHaveBeenCalledWith(false);
  expect(native.invoke).not.toHaveBeenCalled();
});
it.each([
  ["EC2 关机 i-123", "/ec2"],
  ["工作模式 · 切换完成", "/home"],
  ["旧操作", "/ports"],
])("opens the page behind a recorded recent action: %s", (label, path) => {
  commandItems.build.mockReturnValue([{ id: "recent", label, group: "最近操作", kind: "navigate", path }]);
  const close = vi.fn();
  render(
    <MemoryRouter>
      <CommandPalette open onOpenChange={close} enabledToolIds={new Set(["ec2"])} />
      <Destination />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("button", { name: label }));
  expect(screen.getByRole("status")).toHaveTextContent(path);
  expect(close).toHaveBeenCalledWith(false);
});
it("maps recorded actions to existing pages and drops records without a landing page", async () => {
  const { buildCommandItems } = await vi.importActual<typeof import("@/lib/command-items")>("@/lib/command-items");
  localStorage.setItem(
    "lml-recent-actions",
    JSON.stringify([
      { id: "ec2:stop:i-123", label: "EC2 关机 i-123", at: 3 },
      { id: "mode:workbench-work:1700000000000", label: "工作模式 · 切换完成", at: 2 },
      { id: "legacy-record", label: "带路径的旧记录", at: 1, path: "/ports" },
      { id: "mystery", label: "没有落地页的记录", at: 0 },
    ]),
  );

  const recent = buildCommandItems(new Set()).filter((item) => item.group === "最近操作");

  expect(recent.map((item) => [item.label, item.kind, item.path])).toEqual([
    ["EC2 关机 i-123", "navigate", "/ec2"],
    ["工作模式 · 切换完成", "navigate", "/home"],
    ["带路径的旧记录", "navigate", "/ports"],
  ]);
  expect(recent.some((item) => item.actionId)).toBe(false);
});
it("keeps the palette open for an action without a handler", () => {
  commandItems.build.mockReturnValue([
    { id: "dead", label: "未知操作", group: "最近操作", kind: "action", actionId: "unknown:thing" },
  ]);
  const close = vi.fn();
  render(
    <MemoryRouter>
      <CommandPalette open onOpenChange={close} enabledToolIds={new Set()} />
      <Destination />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("button", { name: "未知操作" }));
  expect(close).not.toHaveBeenCalled();
  expect(screen.getByRole("status").textContent).toBe("/");
});

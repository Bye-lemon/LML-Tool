import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MemoryRouter, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import { CommandPalette } from "@/components/layout/CommandPalette";

const native = vi.hoisted(() => ({
  invoke: vi.fn(() => {
    throw new Error("Native operations prohibited in tests");
  }),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke }));
vi.mock("@/hooks/useQueries", () => ({ useNetworkBundleQuery: () => ({ data: { network: { profiles: [] } } }) }));
vi.mock("@/lib/command-items", () => ({
  buildCommandItems: () => [
    { id: "network", label: "预览网络配置", group: "测试", kind: "action", actionId: "network:apply:office profile" },
  ],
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

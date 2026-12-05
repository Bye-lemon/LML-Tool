import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WorkbenchSplit } from "@/components/ui/workbench-split";
import { Field } from "@/components/ui/field";
import { ObjectMenu } from "@/components/ui/object-menu";

let width = 1000;
beforeEach(() => {
  width = 1000;
  localStorage.clear();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({
    width,
    height: 600,
    left: 0,
    right: width,
    top: 0,
    bottom: 600,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const split = () => {
  const view = render(
    <WorkbenchSplit storageKey="test" label="分栏">
      <input aria-label="输入" />
      <button>结果</button>
    </WorkbenchSplit>,
  );
  fireEvent(window, new Event("resize"));
  return view;
};

it("adjusts with keyboard, persists, clamps to panel minimums and resets", async () => {
  const view = split();
  await waitFor(() => expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow"));
  const separator = screen.getByRole("separator");
  fireEvent.keyDown(separator, { key: "ArrowRight" });
  expect(separator).toHaveAttribute("aria-valuenow", "40");
  expect(localStorage.getItem("lml-tool-split:test")).toBe("40");
  fireEvent.keyDown(separator, { key: "Home" });
  expect(Number(separator.getAttribute("aria-valuenow"))).toBeGreaterThanOrEqual(26);
  fireEvent.keyDown(separator, { key: "End" });
  expect(Number(separator.getAttribute("aria-valuenow"))).toBeLessThanOrEqual(63);
  fireEvent.keyDown(separator, { key: "Enter" });
  expect(separator).toHaveAttribute("aria-valuenow", "38");
  view.unmount();
  split();
  await waitFor(() => expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow"));
  expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow", "38");
});

it("stacks on narrow windows without discarding the saved preference", async () => {
  localStorage.setItem("lml-tool-split:test", "50");
  width = 500;
  split();
  expect(screen.queryByRole("separator")).toBeNull();
  expect(screen.getByLabelText("输入")).toBeVisible();
  width = 1000;
  fireEvent(window, new Event("resize"));
  await waitFor(() => expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow", "50"));
});

it("tracks a captured pointer and keeps both panes within their width limits", async () => {
  class TestPointerEvent extends MouseEvent {
    pointerId = 1;
    isPrimary = true;
    pointerType = "mouse";
  }
  vi.stubGlobal("PointerEvent", TestPointerEvent);
  split();
  await waitFor(() => expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow"));
  const separator = screen.getByRole("separator");
  let captured = false;
  separator.setPointerCapture = () => {
    captured = true;
  };
  separator.hasPointerCapture = () => captured;
  separator.releasePointerCapture = () => {
    captured = false;
  };
  fireEvent.pointerDown(separator, {
    button: 0,
    clientX: 380,
    isPrimary: true,
    pointerId: 1,
    pointerType: "mouse",
  });
  fireEvent.pointerMove(separator, { clientX: 500, buttons: 1, pointerId: 1 });
  await waitFor(() => expect(Number(separator.getAttribute("aria-valuenow"))).toBeGreaterThan(38));
  fireEvent.pointerMove(separator, { clientX: 2000 });
  expect(Number(separator.getAttribute("aria-valuenow"))).toBeLessThanOrEqual(63);
  fireEvent.pointerUp(separator);
  fireEvent.pointerMove(separator, { clientX: 0 });
  expect(Number(separator.getAttribute("aria-valuenow"))).toBeLessThanOrEqual(63);
});

it("survives corrupt preferences and denied storage", async () => {
  localStorage.setItem("lml-tool-split:test", "NaN");
  split();
  await waitFor(() => expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow"));
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("denied");
  });
  fireEvent.keyDown(screen.getByRole("separator"), { key: "ArrowRight" });
  expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow", "40");
});

it("associates state-owned field labels, descriptions and errors", () => {
  render(
    <Field label="数量" description="输入正整数" error="必须大于零" busy>
      <input />
    </Field>,
  );
  const input = screen.getByLabelText("数量");
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(input).toHaveAccessibleDescription("输入正整数 必须大于零");
  expect(screen.getByRole("alert")).toHaveTextContent("必须大于零");
});

it("opens object actions with Shift+F10, respects disabled actions and returns focus", async () => {
  const action = vi.fn();
  render(
    <ObjectMenu
      label="文件操作"
      actions={[
        { label: "定位", disabled: true, onSelect: action },
        { label: "关闭", onSelect: action },
      ]}
    >
      文档.pdf
    </ObjectMenu>,
  );
  const trigger = screen.getByRole("button", { name: "文件操作" });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "F10", shiftKey: true });
  expect(await screen.findByRole("menuitem", { name: "定位" })).toHaveAttribute("data-disabled");
  fireEvent.click(screen.getByRole("menuitem", { name: "关闭" }));
  expect(action).toHaveBeenCalledOnce();
  await waitFor(() => expect(trigger).toHaveFocus());
});

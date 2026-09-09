import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { handleWorkbenchKey } from "@/lib/workbench-keyboard";

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  document.body.innerHTML = `<aside data-focus-region tabindex="-1"><button id="nav">导航</button></aside><main id="main-content"><section data-focus-region tabindex="-1"><input id="a"><button id="open-a" data-workbench-command="open">打开 A</button></section><section data-focus-region tabindex="-1"><input id="b"><button id="open-b" data-workbench-command="open">打开 B</button><button id="save" data-workbench-command="save">保存</button></section></main>`;
});
afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});
function press(key: string, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, cancelable: true, ...options });
  handleWorkbenchKey(event);
  return event;
}
it("cycles regions in both directions and skips hidden regions", () => {
  document.getElementById("nav")!.focus();
  expect(press("F6").defaultPrevented).toBe(true);
  expect(document.activeElement?.id).toBe("a");
  press("F6", { shiftKey: true });
  expect(document.activeElement?.id).toBe("nav");
  document.getElementById("a")!.parentElement!.hidden = true;
  press("F6");
  expect(document.activeElement?.id).toBe("b");
});
it("resolves file commands from focus and does not guess between importers", () => {
  const open = vi.spyOn(document.getElementById("open-a")!, "click");
  expect(press("o", { ctrlKey: true }).defaultPrevented).toBe(false);
  document.getElementById("a")!.focus();
  press("o", { ctrlKey: true });
  expect(open).toHaveBeenCalledOnce();
  const save = vi.spyOn(document.getElementById("save")!, "click");
  press("s", { ctrlKey: true });
  expect(save).toHaveBeenCalledOnce();
  document.getElementById("save")!.setAttribute("disabled", "");
  press("s", { ctrlKey: true });
  expect(save).toHaveBeenCalledOnce();
});
it("respects modal focus and IME composition", () => {
  document.getElementById("a")!.focus();
  expect(press("F6", { isComposing: true }).defaultPrevented).toBe(false);
  document.body.insertAdjacentHTML("beforeend", '<div role="dialog">对话框</div>');
  expect(press("F6").defaultPrevented).toBe(false);
  expect(document.activeElement?.id).toBe("a");
});

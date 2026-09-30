import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { handlePreviewGridKeyDown } from "@/lib/preview-grid-navigation";

const activate = vi.fn();
function Grid({ disabled = -1, hidden = -1 }: { disabled?: number; hidden?: number }) {
  return (
    <section data-preview-grid>
      {Array.from({ length: 6 }, (_, index) => (
        <article key={index}>
          <button
            data-preview-trigger
            data-index={index}
            disabled={index === disabled}
            hidden={index === hidden}
            onKeyDown={handlePreviewGridKeyDown}
            onClick={activate}
          >
            预览 {index + 1}
          </button>
          <input aria-label={`选择 ${index + 1}`} type="checkbox" />
        </article>
      ))}
    </section>
  );
}
beforeEach(() => {
  activate.mockReset();
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.hidden) return new DOMRect();
    const index = Number(this.dataset.index);
    return new DOMRect((index % 2) * 130, Math.floor(index / 2) * 150, 120, 140);
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each([
  [1, "ArrowRight", 2],
  [2, "ArrowLeft", 1],
  [1, "ArrowDown", 3],
  [4, "ArrowUp", 2],
  [3, "Home", 1],
  [2, "End", 6],
  [1, "ArrowLeft", 1],
  [6, "ArrowDown", 6],
])("moves preview %i with %s to %i without activating an item", (start, key, end) => {
  render(<Grid />);
  const original = screen.getByRole("button", { name: `预览 ${start}` });
  original.focus();
  fireEvent.keyDown(original, { key });
  expect(screen.getByRole("button", { name: `预览 ${end}` })).toHaveFocus();
  expect(activate).not.toHaveBeenCalled();
  if (start !== end)
    expect(HTMLElement.prototype.scrollIntoView).toHaveBeenLastCalledWith({
      block: "nearest",
      inline: "nearest",
      behavior: "auto",
    });
});
it("skips disabled and hidden cards and leaves checkbox keyboard behavior intact", () => {
  render(<Grid disabled={2} hidden={5} />);
  const first = screen.getByRole("button", { name: "预览 1" });
  first.focus();
  fireEvent.keyDown(first, { key: "ArrowDown" });
  expect(screen.getByRole("button", { name: "预览 5" })).toHaveFocus();
  fireEvent.keyDown(screen.getByRole("button", { name: "预览 5" }), { key: "End" });
  expect(screen.getByRole("button", { name: "预览 5" })).toHaveFocus();
  const checkbox = screen.getByRole("checkbox", { name: "选择 1" });
  checkbox.focus();
  fireEvent.keyDown(checkbox, { key: "ArrowDown" });
  expect(checkbox).toHaveFocus();
});
it("preserves shortcuts and activation keys", () => {
  render(<Grid />);
  const first = screen.getByRole("button", { name: "预览 1" });
  first.focus();
  fireEvent.keyDown(first, { key: "ArrowDown", ctrlKey: true });
  expect(first).toHaveFocus();
  fireEvent.keyDown(first, { key: "Enter" });
  fireEvent.keyDown(first, { key: " " });
  expect(HTMLElement.prototype.scrollIntoView).not.toHaveBeenCalled();
});

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useNavigationButtonFocus } from "@/hooks/useNavigationButtonFocus";

function Navigation({ busy = false, page = 0, onNavigate = () => {}, hidden = false }) {
  const { previousRef, nextRef, navigate } = useNavigationButtonFocus(busy);
  return (
    <div hidden={hidden}>
      <button
        ref={previousRef}
        disabled={busy || page === 0}
        onClick={(e) => navigate("previous", e.currentTarget, onNavigate)}
      >
        Previous
      </button>
      <button
        ref={nextRef}
        disabled={busy || page === 2}
        onClick={(e) => navigate("next", e.currentTarget, onNavigate)}
      >
        Next
      </button>
      <button>Other</button>
    </div>
  );
}

const frame = () => act(() => vi.advanceTimersByTime(20));
function focusBody() {
  document.body.setAttribute("tabindex", "-1");
  document.body.focus();
  document.body.removeAttribute("tabindex");
}
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it.each([
  ["Next", 1, 2, "Previous"],
  ["Previous", 1, 0, "Next"],
] as const)("keeps navigation focus after %s reaches its disabled endpoint", (name, start, end, target) => {
  const view = render(<Navigation page={start} />);
  const trigger = screen.getByRole("button", { name });
  trigger.focus();
  fireEvent.click(trigger);
  view.rerender(<Navigation page={end} />);
  frame();
  expect(screen.getByRole("button", { name: target })).toHaveFocus();
});

it("waits through async loading before choosing the available endpoint control", () => {
  const view = render(<Navigation page={1} />);
  const trigger = screen.getByRole("button", { name: "Next" });
  trigger.focus();
  fireEvent.click(trigger);
  view.rerender(<Navigation busy page={1} />);
  focusBody();
  frame();
  expect(document.body).toHaveFocus();
  view.rerender(<Navigation page={2} />);
  frame();
  expect(screen.getByRole("button", { name: "Previous" })).toHaveFocus();
});

it("returns to the initiating button when an async page is not at a boundary", () => {
  const view = render(<Navigation />);
  const trigger = screen.getByRole("button", { name: "Next" });
  trigger.focus();
  fireEvent.click(trigger);
  view.rerender(<Navigation busy />);
  focusBody();
  frame();
  view.rerender(<Navigation page={1} />);
  frame();
  expect(trigger).toHaveFocus();
});

it("keeps the focus request if busy starts from a later effect", () => {
  const view = render(<Navigation />);
  const trigger = screen.getByRole("button", { name: "Next" });
  trigger.focus();
  fireEvent.click(trigger);
  frame();
  view.rerender(<Navigation busy />);
  focusBody();
  frame();
  view.rerender(<Navigation page={1} />);
  frame();
  expect(trigger).toHaveFocus();
});

it("does not reclaim focus after the user moved elsewhere, even if that control later blurs", () => {
  const view = render(<Navigation page={1} />);
  const trigger = screen.getByRole("button", { name: "Next" });
  trigger.focus();
  fireEvent.click(trigger);
  screen.getByRole("button", { name: "Other" }).focus();
  focusBody();
  view.rerender(<Navigation page={2} />);
  frame();
  expect(document.body).toHaveFocus();
});

it("does not focus a navigation control when its panel becomes hidden", () => {
  const view = render(<Navigation page={1} />);
  const trigger = screen.getByRole("button", { name: "Next" });
  trigger.focus();
  fireEvent.click(trigger);
  view.rerender(<Navigation page={2} hidden />);
  focusBody();
  frame();
  expect(document.body).toHaveFocus();
});

it("does not create a focus request for a click that did not focus the navigation button", () => {
  const view = render(<Navigation page={1} />);
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  view.rerender(<Navigation page={2} />);
  frame();
  expect(document.body).toHaveFocus();
});

it("cancels an async request when its panel is hidden and later shown again", () => {
  const view = render(<Navigation page={1} />);
  const trigger = screen.getByRole("button", { name: "Next" });
  trigger.focus();
  fireEvent.click(trigger);
  view.rerender(<Navigation page={1} busy hidden />);
  focusBody();
  frame();
  view.rerender(<Navigation page={2} />);
  frame();
  expect(document.body).toHaveFocus();
});

it("cancels pending navigation focus on unmount", () => {
  const view = render(<Navigation page={1} />);
  const trigger = screen.getByRole("button", { name: "Next" });
  trigger.focus();
  fireEvent.click(trigger);
  view.unmount();
  frame();
  expect(document.body).toHaveFocus();
});

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LookScannedParamsForm } from "@/components/look-scanned/LookScannedParamsForm";
import { TooltipProvider } from "@/components/ui/tooltip";
import { defaultScanParams, type ScanParams } from "@/lib/look-scanned";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function form(disabled: boolean, onParamsChange: (next: ScanParams) => void, dpi = 150) {
  return (
    <TooltipProvider>
      <LookScannedParamsForm
        params={{ ...defaultScanParams(), dpi }}
        seedInput=""
        onParamsChange={onParamsChange}
        onSeedChange={() => {}}
        onApplyPreset={() => {}}
        disabled={disabled}
      />
    </TooltipProvider>
  );
}

it("restores the DPI input focus after its rasterization disables and re-enables the form", () => {
  const onParamsChange = vi.fn();
  const view = render(form(false, onParamsChange));
  const dpi = screen.getByRole("spinbutton", { name: "DPI数值" });
  dpi.focus();
  fireEvent.change(dpi, { target: { value: "72" } });
  fireEvent.keyDown(dpi, { key: "Enter" });
  expect(onParamsChange).toHaveBeenCalledWith(expect.objectContaining({ dpi: 72 }));
  view.rerender(form(true, onParamsChange, 72));
  document.body.setAttribute("tabindex", "-1");
  document.body.focus();
  document.body.removeAttribute("tabindex");
  expect(document.body).toHaveFocus();
  expect(dpi).toBeDisabled();
  act(() => vi.runOnlyPendingTimers());
  view.rerender(form(false, onParamsChange, 72));
  act(() => vi.runOnlyPendingTimers());
  expect(dpi).toHaveFocus();
});

it("does not reclaim DPI focus when the user focuses another control during rasterization", () => {
  const onParamsChange = vi.fn();
  const view = render(form(false, onParamsChange));
  const dpi = screen.getByRole("spinbutton", { name: "DPI数值" });
  dpi.focus();
  fireEvent.change(dpi, { target: { value: "72" } });
  fireEvent.keyDown(dpi, { key: "Enter" });
  view.rerender(form(true, onParamsChange, 72));
  const other = document.createElement("button");
  document.body.append(other);
  other.focus();
  view.rerender(form(false, onParamsChange, 72));
  act(() => vi.runOnlyPendingTimers());
  expect(other).toHaveFocus();
  other.remove();
});

it("keeps the original DPI focus request when disabling the input also commits its old blur handler", () => {
  const onParamsChange = vi.fn();
  const view = render(form(false, onParamsChange));
  const dpi = screen.getByRole("spinbutton", { name: "DPI数值" });
  dpi.focus();
  fireEvent.change(dpi, { target: { value: "72" } });
  fireEvent.keyDown(dpi, { key: "Enter" });
  // Chrome may move focus before React finishes updating the disabled input's props.
  document.body.setAttribute("tabindex", "-1");
  document.body.focus();
  document.body.removeAttribute("tabindex");
  fireEvent.blur(dpi);
  expect(onParamsChange).toHaveBeenCalledTimes(3);
  view.rerender(form(true, onParamsChange, 72));
  act(() => vi.runOnlyPendingTimers());
  view.rerender(form(false, onParamsChange, 72));
  act(() => vi.runOnlyPendingTimers());
  expect(dpi).toHaveFocus();
});

it("waits for delayed rasterization even if an animation frame runs before the busy effect", () => {
  const onParamsChange = vi.fn();
  const view = render(form(false, onParamsChange));
  const dpi = screen.getByRole("spinbutton", { name: "DPI数值" });
  dpi.focus();
  fireEvent.change(dpi, { target: { value: "72" } });
  fireEvent.keyDown(dpi, { key: "Enter" });
  view.rerender(form(false, onParamsChange, 72));
  act(() => vi.runOnlyPendingTimers());
  expect(dpi).toHaveFocus();
  view.rerender(form(true, onParamsChange, 72));
  document.body.setAttribute("tabindex", "-1");
  document.body.focus();
  document.body.removeAttribute("tabindex");
  act(() => vi.runOnlyPendingTimers());
  view.rerender(form(false, onParamsChange, 72));
  act(() => vi.runOnlyPendingTimers());
  expect(dpi).toHaveFocus();
});

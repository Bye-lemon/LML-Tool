import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useKonamiCode } from "../src/hooks/useKonamiCode";
import { KONAMI_CODE, KonamiSequence } from "../src/lib/konami";

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

function press(code: string, init: KeyboardEventInit = {}, target: EventTarget = document) {
  act(() => {
    target.dispatchEvent(new KeyboardEvent("keydown", { code, key: code, bubbles: true, cancelable: true, ...init }));
  });
}

function typeCode(target: EventTarget = document) {
  for (const code of KONAMI_CODE) press(code, {}, target);
}

describe("KonamiSequence", () => {
  it("matches the classic sequence and resets after firing", () => {
    const onMatch = vi.fn();
    const sequence = new KonamiSequence(onMatch, 1000);
    let now = 0;
    for (const code of KONAMI_CODE) {
      now += 100;
      sequence.push(code, now);
    }
    expect(onMatch).toHaveBeenCalledTimes(1);
    expect(sequence.progress).toBe(0);
  });

  it("restarts when the first key repeats mid-sequence", () => {
    const sequence = new KonamiSequence(vi.fn());
    sequence.push("ArrowUp", 0);
    sequence.push("ArrowUp", 10);
    sequence.push("ArrowUp", 20);
    expect(sequence.progress).toBe(1);
  });

  it("drops progress after the typing timeout", () => {
    const sequence = new KonamiSequence(vi.fn(), 500);
    sequence.push("ArrowUp", 0);
    sequence.push("ArrowUp", 100);
    expect(sequence.progress).toBe(2);
    sequence.push("ArrowDown", 1000);
    expect(sequence.progress).toBe(0);
  });

  it("ignores modifier keys and resets on a wrong key", () => {
    const sequence = new KonamiSequence(vi.fn(), 5000);
    sequence.push("ArrowUp", 0);
    sequence.push("ShiftLeft", 10);
    sequence.push("ArrowUp", 20);
    expect(sequence.progress).toBe(2);
    sequence.push("ArrowLeft", 30);
    expect(sequence.progress).toBe(0);
  });
});

describe("useKonamiCode", () => {
  it("fires only after the full code", () => {
    const onMatch = vi.fn();
    renderHook(() => useKonamiCode(onMatch));
    for (const code of KONAMI_CODE.slice(0, -1)) press(code);
    expect(onMatch).not.toHaveBeenCalled();
    press(KONAMI_CODE[KONAMI_CODE.length - 1]);
    expect(onMatch).toHaveBeenCalledTimes(1);
  });

  it("ignores typing in editors and while a dialog is open", () => {
    const onMatch = vi.fn();
    renderHook(() => useKonamiCode(onMatch));
    const input = document.createElement("input");
    document.body.append(input);
    input.focus();
    typeCode(input);
    expect(onMatch).not.toHaveBeenCalled();
    input.remove();

    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.append(dialog);
    typeCode();
    expect(onMatch).not.toHaveBeenCalled();
  });

  it("ignores held keys and modifier shortcuts", () => {
    const onMatch = vi.fn();
    renderHook(() => useKonamiCode(onMatch));
    press("ArrowUp", { repeat: true });
    for (const code of KONAMI_CODE) press(code, { ctrlKey: true });
    expect(onMatch).not.toHaveBeenCalled();
    typeCode();
    expect(onMatch).toHaveBeenCalledTimes(1);
  });

  it("can be disabled", () => {
    const onMatch = vi.fn();
    const view = renderHook(({ enabled }) => useKonamiCode(onMatch, enabled), { initialProps: { enabled: false } });
    typeCode();
    expect(onMatch).not.toHaveBeenCalled();
    view.rerender({ enabled: true });
    typeCode();
    expect(onMatch).toHaveBeenCalledTimes(1);
  });
});

import { describe, expect, it } from "vitest";
import { formatShortcutKeys, KEYBOARD_SHORTCUTS } from "../src/lib/shortcuts";

describe("shortcuts", () => {
  it("formats shortcut keys with plus separator", () => {
    expect(formatShortcutKeys(["Ctrl", ","])).toBe("Ctrl + ,");
    expect(formatShortcutKeys(["Alt", "1"])).toBe("Alt + 1");
  });

  it("defines unique shortcut ids", () => {
    const ids = KEYBOARD_SHORTCUTS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

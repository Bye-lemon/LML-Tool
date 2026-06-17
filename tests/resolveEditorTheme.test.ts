import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveEditorTheme } from "../src/hooks/useResolvedEditorTheme";

describe("resolveEditorTheme", () => {
  let classList: Set<string>;
  let dataTheme: string | null;

  beforeEach(() => {
    classList = new Set<string>();
    dataTheme = null;
    vi.stubGlobal("document", {
      documentElement: {
        classList: {
          contains: (name: string) => classList.has(name),
        },
        getAttribute: (name: string) => {
          if (name === "data-theme") return dataTheme;
          return null;
        },
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("follows dark class on document", () => {
    classList.add("dark");
    expect(resolveEditorTheme()).toBe("dark");
  });

  it("follows data-theme dark", () => {
    dataTheme = "dark";
    expect(resolveEditorTheme()).toBe("dark");
  });

  it("defaults to light when not dark", () => {
    expect(resolveEditorTheme()).toBe("light");
  });
});

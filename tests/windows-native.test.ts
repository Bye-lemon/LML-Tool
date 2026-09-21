import { describe, expect, it } from "vitest";
import { accentTokens, loadAccentMode } from "@/lib/windows-appearance";
import { summarizeDesktopTasks } from "@/lib/desktop-tasks";

function luminance(hex: string) {
  const channels = hex
    .slice(1)
    .match(/../g)!
    .map((v) => parseInt(v, 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}
describe("Windows personalized accent", () => {
  it("follows Windows by default while preserving an explicit theme accent preference", () => {
    const previous = localStorage.getItem("lml-windows-accent");
    try {
      localStorage.removeItem("lml-windows-accent");
      expect(loadAccentMode()).toBe("system");
      localStorage.setItem("lml-windows-accent", "blue");
      expect(loadAccentMode()).toBe("system");
      localStorage.setItem("lml-windows-accent", "theme");
      expect(loadAccentMode()).toBe("theme");
      localStorage.setItem("lml-windows-accent", "system");
      expect(loadAccentMode()).toBe("system");
    } finally {
      if (previous === null) localStorage.removeItem("lml-windows-accent");
      else localStorage.setItem("lml-windows-accent", previous);
    }
  });
  it("keeps labels readable for extreme and saturated user colors in both themes", () => {
    for (const accent of ["#000000", "#ffffff", "#ffff00", "#0000ff", "#ff00ff", "#00ff00", "#888888"]) {
      for (const dark of [false, true]) {
        const colors = accentTokens(accent, dark);
        for (const key of ["--primary", "--primary-hover", "--primary-pressed"]) {
          const lightness = luminance(colors[key]);
          const contrast = dark ? (lightness + 0.05) / 0.05 : 1.05 / (lightness + 0.05);
          expect(contrast, `${accent} ${key} ${dark}`).toBeGreaterThanOrEqual(7);
        }
      }
    }
    expect(accentTokens("url(external)", true)).toEqual({});
  });
});
describe("shared taskbar progress", () => {
  it("clears completed work and handles unknown, paused and failing tasks", () => {
    expect(summarizeDesktopTasks([])).toEqual({ status: "none" });
    expect(
      summarizeDesktopTasks([
        { state: "running", progress: 20 },
        { state: "running", progress: 80 },
      ]),
    ).toEqual({ status: "normal", progress: 50 });
    expect(summarizeDesktopTasks([{ state: "running" }]).status).toBe("indeterminate");
    expect(summarizeDesktopTasks([{ state: "paused", progress: 30 }]).status).toBe("paused");
    expect(summarizeDesktopTasks([{ state: "running", progress: 20 }, { state: "error" }]).status).toBe("error");
  });
});

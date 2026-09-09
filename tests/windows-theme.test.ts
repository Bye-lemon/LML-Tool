import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync("src/styles/windows-theme.css", "utf8");
function tokens(block: string) {
  return Object.fromEntries([...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]));
}
const light = tokens(source.split(":root {")[1].split("\n}")[0]);
const dark = { ...light, ...tokens(source.split(".dark {")[1].split("\n}")[0]) };

function luminance(hex: string) {
  const values = hex
    .replace("#", "")
    .match(/../g)!
    .map((v) => parseInt(v, 16) / 255);
  const [r, g, b] = values.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return r * 0.2126 + g * 0.7152 + b * 0.0722;
}
function contrast(a: string, b: string) {
  const x = luminance(a),
    y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

for (const [name, theme] of [
  ["light", light],
  ["dark", dark],
] as const) {
  describe(`${name} Windows palette`, () => {
    it("keeps normal text, links, action labels and status text at 4.5:1", () => {
      const pairs = [
        ["--foreground", "--background"],
        ["--muted-foreground", "--background"],
        ["--muted-foreground", "--card"],
        ["--link", "--background"],
        ["--primary-foreground", "--primary"],
        ["--primary-foreground", "--primary-hover"],
        ["--primary-foreground", "--primary-pressed"],
        ["--selection-text", "--selection"],
        ["--success", "--success-surface"],
        ["--warning", "--warning-surface"],
        ["--destructive", "--destructive-surface"],
        ["--destructive-foreground", "--destructive"],
      ];
      for (const [fg, bg] of pairs) {
        expect(contrast(theme[fg], theme[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    });

    it("keeps control boundaries and the keyboard outline at 3:1", () => {
      expect(contrast(theme["--input"], theme["--control"])).toBeGreaterThanOrEqual(3);
      expect(contrast(theme["--ring"], theme["--background"])).toBeGreaterThanOrEqual(3);
    });
  });
}

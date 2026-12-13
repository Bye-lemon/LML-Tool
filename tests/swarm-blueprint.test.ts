import { describe, expect, it } from "vitest";
import {
  decodeCssString,
  layoutTextLines,
  maskSwarmFieldValue,
  normalizeTextNode,
  parseCssColor,
  parseLinearGradient,
  rotationFromAngle,
  rotationFromMatrix,
  splitTopLevel,
  tokenizeText,
} from "../src/lib/swarm/blueprint";
import { swarmCursorCount, swarmTypeDuration } from "../src/lib/swarm/engine";

describe("swarm color parsing", () => {
  it("reads rgb, rgba, hex and transparent colors", () => {
    expect(parseCssColor("rgb(255, 0, 0)")).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(parseCssColor("rgba(0, 0, 0, 0.03)")).toEqual({ r: 0, g: 0, b: 0, a: 0.03 });
    expect(parseCssColor("rgb(0 0 0 / 3%)")).toEqual({ r: 0, g: 0, b: 0, a: 0.03 });
    expect(parseCssColor("#0af")).toEqual({ r: 0, g: 170, b: 255, a: 1 });
    expect(parseCssColor("#ff0000")?.a).toBe(1);
    expect(parseCssColor("#00000080")?.a).toBeCloseTo(128 / 255, 5);
    expect(parseCssColor("transparent")).toEqual({ r: 0, g: 0, b: 0, a: 0 });
    expect(parseCssColor("color-mix(in srgb, red, blue)")).toBeNull();
    expect(parseCssColor("")).toBeNull();
  });

  it("splits comma lists outside of function calls", () => {
    expect(splitTopLevel("a, rgb(1, 2, 3), c", ",")).toEqual(["a", " rgb(1, 2, 3)", " c"]);
  });
});

describe("swarm gradient parsing", () => {
  it("reads angle and stops", () => {
    const gradient = parseLinearGradient("linear-gradient(90deg, rgb(255, 0, 0) 0%, rgba(0, 0, 255, 0.5) 100%)");
    expect(gradient?.angle).toBe(90);
    expect(gradient?.stops).toHaveLength(2);
    expect(gradient?.stops[0].color).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(gradient?.stops[1].color.a).toBe(0.5);
    expect(gradient?.stops[1].at).toBe(1);
  });

  it("maps keyword directions and fills missing stop positions", () => {
    const gradient = parseLinearGradient("linear-gradient(to bottom, #000, #fff)");
    expect(gradient?.angle).toBe(180);
    expect(gradient?.stops.map((stop) => stop.at)).toEqual([0, 1]);
  });

  it("rejects gradients it cannot paint", () => {
    expect(parseLinearGradient("linear-gradient(90deg, color-mix(in srgb, red, blue))")).toBeNull();
    expect(parseLinearGradient("radial-gradient(circle, #000, #fff)")).toBeNull();
    expect(parseLinearGradient("none")).toBeNull();
  });
});

describe("swarm CSS string decoding", () => {
  it("decodes quoted icon glyph escapes", () => {
    expect(decodeCssString('"\\e80f "')).toBe("\ue80f");
    expect(decodeCssString("'\\201C'")).toBe("\u201C");
    expect(decodeCssString('""')).toBe("");
    expect(decodeCssString("none")).toBe("");
    expect(decodeCssString(undefined)).toBe("");
  });
});

describe("swarm text layout", () => {
  const measure = (text: string) => text.length * 10;

  it("collapses whitespace unless the node preserves it", () => {
    expect(normalizeTextNode("  a \n b  ", "normal")).toBe(" a b ");
    expect(normalizeTextNode("   ", "normal")).toBe("");
    expect(normalizeTextNode("a\n b", "pre-wrap")).toBe("a\n b");
  });

  it("splits CJK runs into single characters", () => {
    expect(tokenizeText("你好 world")).toEqual(["你", "好 ", "world"]);
  });

  it("wraps text into the captured line boxes", () => {
    expect(layoutTextLines("aaaa bbbb cccc", [60, 60, 60], measure)).toEqual(["aaaa", "bbbb", "cccc"]);
    expect(layoutTextLines("aa", [60, 60], measure)).toEqual(["aa", ""]);
  });

  it("hard-breaks a word wider than its line", () => {
    expect(layoutTextLines("abcdefgh", [40], measure)).toEqual(["abcd"]);
  });
});

describe("swarm engine sizing", () => {
  it("scales the cursor swarm with the viewport and clamps it", () => {
    expect(swarmCursorCount(1920, 1080)).toBe(10);
    expect(swarmCursorCount(320, 200)).toBe(8);
    expect(swarmCursorCount(0, 0)).toBe(8);
  });
});

describe("swarm rotation", () => {
  it("reads standalone rotate angles at right angles only", () => {
    expect(rotationFromAngle("180deg")).toBe(180);
    expect(rotationFromAngle("-90deg")).toBe(270);
    expect(rotationFromAngle("0.5turn")).toBe(180);
    expect(rotationFromAngle("3.141592653589793rad")).toBe(180);
    expect(rotationFromAngle("45deg")).toBe(0);
    expect(rotationFromAngle("none")).toBe(0);
  });

  it("reads rotate matrices and ignores mirrors or scales", () => {
    expect(rotationFromMatrix("matrix(0, -1, 1, 0, 0, 0)")).toBe(270);
    expect(rotationFromMatrix("matrix(-1, 0, 0, -1, 0, 0)")).toBe(180);
    expect(rotationFromMatrix("matrix(-1, 0, 0, 1, 0, 0)")).toBe(0);
    expect(rotationFromMatrix("matrix(2, 0, 0, 2, 0, 0)")).toBe(0);
    expect(rotationFromMatrix("matrix(0.866, 0.5, -0.5, 0.866, 0, 0)")).toBe(0);
    expect(rotationFromMatrix("none")).toBe(0);
  });
});

describe("swarm secrets", () => {
  it("masks secret field values without leaking their length", () => {
    expect(maskSwarmFieldValue("hunter2", true)).toBe("••••••••");
    expect(maskSwarmFieldValue("a-very-long-token", true)).toBe("••••••••");
    expect(maskSwarmFieldValue("", true)).toBe("");
    expect(maskSwarmFieldValue("visible", false)).toBe("visible");
  });
});

describe("swarm typing duration", () => {
  it("gives short labels a visible typing beat and caps long paragraphs", () => {
    expect(swarmTypeDuration(1)).toBeCloseTo(0.35, 5);
    expect(swarmTypeDuration(2)).toBeCloseTo(0.35, 5);
    expect(swarmTypeDuration(10)).toBeCloseTo(0.5, 5);
    expect(swarmTypeDuration(200)).toBeCloseTo(1.7, 5);
  });
});

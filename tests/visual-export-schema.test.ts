import { describe, expect, it } from "vitest";
import {
  DEFAULT_ENVELOPE_VERSION,
  defaultEnvelopeFilename,
  isEnvelope,
  makeEnvelope,
  parseEnvelope,
  prepareEnvelopeSave,
  serializeEnvelope,
} from "../src/lib/visual/export-schema";
import {
  opencvSnippetForTool,
  snippetAffine,
  snippetEdgeCanny,
  snippetHsvThreshold,
  snippetMorphology,
} from "../src/lib/visual/opencv-snippets";

describe("visual export envelope", () => {
  it("makeEnvelope / parseEnvelope round-trip", () => {
    const params = { hmin: 0, hmax: 34, smin: 42, smax: 255, vmin: 38, vmax: 255 };
    const env = makeEnvelope("hsv-threshold", params);
    expect(env.version).toBe(DEFAULT_ENVELOPE_VERSION);
    expect(isEnvelope(env)).toBe(true);

    const text = serializeEnvelope(env);
    expect(text).toContain("\n");
    const parsed = parseEnvelope(text);
    expect(parsed).toEqual(env);
    expect(parseEnvelope(JSON.parse(text))).toEqual(env);
  });

  it("accepts explicit version and rejects invalid envelopes", () => {
    expect(makeEnvelope("edge-canny", { t1: 1 }, 2).version).toBe(2);
    expect(parseEnvelope(null)).toBeNull();
    expect(parseEnvelope("{")).toBeNull();
    expect(parseEnvelope({ toolId: "", version: 1, params: {} })).toBeNull();
    expect(parseEnvelope({ toolId: "x", version: "1", params: {} })).toBeNull();
    expect(isEnvelope({ toolId: "x", version: 1 })).toBe(false);
  });

  it("prepareEnvelopeSave yields pretty JSON + suggested name", () => {
    const env = makeEnvelope("morphology", { op: "open", kernel: 3 });
    const { text, suggestedName } = prepareEnvelopeSave(env);
    expect(suggestedName).toBe(defaultEnvelopeFilename("morphology"));
    expect(suggestedName.endsWith(".json")).toBe(true);
    expect(parseEnvelope(text)?.toolId).toBe("morphology");
  });
});

describe("opencv snippets", () => {
  it("hsv-threshold snippet includes cv2.inRange", () => {
    const code = snippetHsvThreshold({
      hmin: 0,
      hmax: 34,
      smin: 42,
      smax: 255,
      vmin: 38,
      vmax: 255,
    });
    expect(code).toContain("cv2.inRange");
    expect(code).toContain("COLOR_BGR2HSV");
  });

  it("edge-canny snippet includes Canny", () => {
    const code = snippetEdgeCanny({ blurRadius: 1, t1: 50, t2: 150, l2gradient: false });
    expect(code).toContain("cv2.Canny");
    expect(code).toContain("GaussianBlur");
  });

  it("morphology snippets cover erode/dilate/open/close", () => {
    expect(snippetMorphology({ op: "erode", kernel: 3 })).toContain("cv2.erode");
    expect(snippetMorphology({ op: "dilate", kernel: 3 })).toContain("cv2.dilate");
    expect(snippetMorphology({ op: "open", kernel: 3, iterations: 2 })).toContain("MORPH_OPEN");
    expect(snippetMorphology({ op: "close", kernel: 5 })).toContain("MORPH_CLOSE");
    expect(snippetMorphology({ op: "open", kernel: 3 })).toContain("getStructuringElement");
  });

  it("affine snippet includes warpAffine", () => {
    const composed = snippetAffine({ angleDeg: 15, scale: 1.2, tx: 10, ty: -5 });
    expect(composed).toContain("cv2.warpAffine");
    expect(composed).toContain("getRotationMatrix2D");

    const matrix = snippetAffine({
      matrix: [
        [1, 0, 10],
        [0, 1, 20],
      ],
      outW: 100,
      outH: 80,
    });
    expect(matrix).toContain("cv2.warpAffine");
    expect(matrix).toContain("np.float32");
  });

  it("opencvSnippetForTool dispatches and unknown tool does not throw", () => {
    const hsv = opencvSnippetForTool("hsv-threshold", {
      hmin: 0,
      hmax: 10,
      smin: 0,
      smax: 255,
      vmin: 0,
      vmax: 255,
    });
    expect(hsv).toContain("cv2.inRange");

    expect(opencvSnippetForTool("edge-canny", { blurRadius: 0, t1: 30, t2: 90 })).toContain("cv2.Canny");

    expect(opencvSnippetForTool("morphology", { op: "open", kernel: 3, iterations: 1 })).toContain("MORPH_OPEN");

    expect(opencvSnippetForTool("affine-warp", { angleDeg: 5 })).toContain("cv2.warpAffine");
    expect(opencvSnippetForTool("affine", { scale: 2 })).toContain("cv2.warpAffine");

    expect(() => opencvSnippetForTool("not-a-tool", { foo: 1 })).not.toThrow();
    expect(opencvSnippetForTool("not-a-tool", { foo: 1 })).toBeNull();
    expect(opencvSnippetForTool("hsv-threshold", { bad: true })).toBeNull();
  });
});

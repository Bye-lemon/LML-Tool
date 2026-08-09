import { describe, expect, it } from "vitest";
import { opencvSnippetForTool, snippetMorphology } from "../src/lib/visual/opencv-snippets";

describe("opencv-snippets extras", () => {
  it("nested hsv range under params.range works", () => {
    const code = opencvSnippetForTool("hsv-threshold", {
      range: { hmin: 10, hmax: 20, smin: 30, smax: 40, vmin: 50, vmax: 60 },
    });
    expect(code).toContain("cv2.inRange");
    expect(code).toContain("[10, 30, 50]");
    expect(code).toContain("[20, 40, 60]");
  });

  it("morph shape constants appear in snippet", () => {
    expect(snippetMorphology({ op: "dilate", kernel: 3, shape: "ellipse" })).toContain("MORPH_ELLIPSE");
    expect(snippetMorphology({ op: "erode", kernel: 3, shape: "cross" })).toContain("MORPH_CROSS");
  });
});

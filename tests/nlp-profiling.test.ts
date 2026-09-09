import { expect, it } from "vitest";
import { representUnicode } from "@/lib/nlp-unicode";

it("converts emoji and isolated surrogates to explicit, lossless UTF16 and JS representations", () => {
  expect(representUnicode("A👋", "codepoints")).toBe("U+0041 U+1F44B");
  expect(representUnicode("A👋", "utf16")).toBe("0041 D83D DC4B");
  expect(representUnicode("👋", "utf8")).toBe("F0 9F 91 8B");
  expect(representUnicode("👋\ud800", "js")).toBe("\\u{1F44B}\\uD800");
});

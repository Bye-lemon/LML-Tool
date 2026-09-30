import { describe, expect, it } from "vitest";
import { MAX_PDF_INPUT_BYTES, validatePdfInputSize } from "@/lib/pdfjs";

describe("PDF input limits", () => {
  it("accepts the existing 64 MiB native-picker limit", () => {
    expect(() => validatePdfInputSize(0)).not.toThrow();
    expect(() => validatePdfInputSize(MAX_PDF_INPUT_BYTES)).not.toThrow();
  });

  it("rejects oversized and invalid file sizes before reading bytes", () => {
    for (const size of [MAX_PDF_INPUT_BYTES + 1, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => validatePdfInputSize(size)).toThrow("64 MiB");
    }
  });
});

import { expect, it } from "vitest";
import { createPdfDocument } from "@/lib/look-scanned/load";
it("owns one stable PDF byte copy shared by the content seed", () => {
  const bytes = new Uint8Array([1, 2]),
    pdf = createPdfDocument(bytes, "test.pdf");
  bytes[0] = 9;
  expect(pdf.pdfBytes?.[0]).toBe(1);
  expect(pdf.seedBytes).toBe(pdf.pdfBytes);
});

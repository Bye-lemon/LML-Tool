import { expect, it } from "vitest";
import { decodeUtf8Base64, encodeUtf8Base64, normalizeBase64Payload, formatBase64Payload } from "@/lib/base64-codec";
it("round trips UTF8 multilingual text and emoji without Latin1 loss", () => {
  const text = "你好，世界 🌍 café\n\u0000";
  expect(decodeUtf8Base64(encodeUtf8Base64(text))).toBe(text);
  expect(decodeUtf8Base64(encodeUtf8Base64(text, true, false))).toBe(text);
});
it("supports URL-safe alphabet and omitted padding", () => {
  expect(formatBase64Payload("+/8=", true, false)).toBe("-_8");
  expect(normalizeBase64Payload(" -_8 \n")).toBe("+/8=");
  expect(normalizeBase64Payload("YQ")).toBe("YQ==");
});
it.each(["a", "Y===", "YQ=", "YQ===", "Y=Q=", "YR==", "YQ$=", "+_8=", "Zg==junk"])(
  "rejects malformed payload %s",
  (input) => expect(() => normalizeBase64Payload(input)).toThrow(),
);
it("rejects decoded binary bytes that are not UTF8", () =>
  expect(() => decodeUtf8Base64("/w==")).toThrow("不是有效 UTF-8"));

import { describe, expect, it } from "vitest";
import { navLinkSchema, proxyFormSchema } from "../src/pages/settings/config-forms/schemas";

describe("config form schemas", () => {
  it("rejects duplicate proxy profile ids", () => {
    const result = proxyFormSchema.safeParse({
      profiles: [
        { key: "a", id: "main", name: "A", server: "http://127.0.0.1:7890", bypass: "", bypass_local: false },
        { key: "b", id: "main", name: "B", server: "http://127.0.0.1:7891", bypass: "", bypass_local: true },
      ],
    });
    expect(result.success).toBe(false);
  });

  it("requires http(s) nav urls", () => {
    expect(navLinkSchema.safeParse({ key: "1", label: "x", url: "ftp://bad" }).success).toBe(false);
    expect(navLinkSchema.safeParse({ key: "1", label: "x", url: "https://example.com" }).success).toBe(true);
  });
});

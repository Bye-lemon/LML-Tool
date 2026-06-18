import { describe, expect, it } from "vitest";
import { navLinkSchema, proxyFormSchema } from "../src/pages/settings/config-forms/schemas";

describe("config form schemas", () => {
  it("rejects duplicate server profile ids", () => {
    const result = proxyFormSchema.safeParse({
      serverProfiles: [
        { key: "a", id: "clash", name: "A", server: "127.0.0.1:7890" },
        { key: "b", id: "clash", name: "B", server: "127.0.0.1:7891" },
      ],
      bypassProfiles: [],
      bypass_local: false,
      default_server_profile: "",
      default_bypass_profiles: [],
    });
    expect(result.success).toBe(false);
  });

  it("requires http(s) nav urls", () => {
    expect(navLinkSchema.safeParse({ key: "1", label: "x", url: "ftp://bad" }).success).toBe(false);
    expect(navLinkSchema.safeParse({ key: "1", label: "x", url: "https://example.com" }).success).toBe(true);
  });
});

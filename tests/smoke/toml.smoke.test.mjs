/**
 * 冒烟：与配置页相同的 TOML 依赖可解析/序列化（不加载 CodeMirror 等浏览器模块）。
 */
import { describe, it, expect } from "vitest";
import * as TOML from "@iarna/toml";

describe("@iarna/toml smoke", () => {
  it("parses minimal table", () => {
    const obj = TOML.parse(`[tenants.a]\nregion = "us-east-1"`);
    expect(obj.tenants.a.region).toBe("us-east-1");
  });

  it("stringifies roundtrip keys", () => {
    const src = { x: 1, nested: { y: "z" } };
    const back = TOML.parse(TOML.stringify(src));
    expect(back).toEqual(src);
  });
});

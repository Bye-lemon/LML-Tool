/**
 * config-editor 纯函数：parseTomlSafe / stringifyToml（不加载 CodeMirror）。
 */
import { describe, it, expect } from "vitest";
import { parseTomlSafe, stringifyToml } from "../src/config-editor/toml.js";

describe("parseTomlSafe", () => {
  it("returns empty object for blank input", () => {
    expect(parseTomlSafe("")).toEqual({});
    expect(parseTomlSafe("   \n  ")).toEqual({});
    expect(parseTomlSafe(null)).toEqual({});
  });

  it("returns null for invalid TOML", () => {
    expect(parseTomlSafe("[broken")).toBeNull();
    expect(parseTomlSafe("key =")).toBeNull();
    expect(parseTomlSafe("[[array\nincomplete = true")).toBeNull();
  });

  it("parses [general] section", () => {
    const obj = parseTomlSafe('[general]\ntheme_mode = "dark"\n');
    expect(obj.general.theme_mode).toBe("dark");
  });

  it("parses nested ec2 tenant tables", () => {
    const obj = parseTomlSafe(`[ec2.tenants.prod]\nregion = "us-east-1"\nprofile = "default"\n`);
    expect(obj.ec2.tenants.prod.region).toBe("us-east-1");
    expect(obj.ec2.tenants.prod.profile).toBe("default");
  });
});

describe("stringifyToml", () => {
  it("roundtrips simple objects via parseTomlSafe", () => {
    const src = { general: { theme_mode: "system" }, nav: { items: [] } };
    const back = parseTomlSafe(stringifyToml(src));
    expect(back).toEqual(src);
  });

  it("roundtrips env profile structures", () => {
    const src = {
      env: {
        npm: {
          active: "cn",
          profiles: { cn: { registry: "https://registry.npmmirror.com" } },
        },
      },
    };
    const text = stringifyToml(src);
    expect(text).toContain("registry");
    expect(parseTomlSafe(text)).toEqual(src);
  });

  it("throws with readable message when serialization fails", () => {
    const circular = {};
    circular.self = circular;
    expect(() => stringifyToml(circular)).toThrow(/序列化 TOML 失败/);
  });
});

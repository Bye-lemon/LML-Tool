import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { adaptBrowserDependency, assertBrowserDependencyVersion } from "../scripts/browser-dependencies.mjs";
import { parseTomlSafe, stringifyToml } from "../src/lib/toml";

const require = createRequire(import.meta.url);
const parserPath = require.resolve("@iarna/toml/lib/toml-parser.js");
const controllerPath = require.resolve("@page-agent/page-controller");

describe("browser dependency adaptations", () => {
  it("keeps TOML scalar, date, unicode and nested table roundtrips and rejects invalid input", () => {
    const source = { title: "中文", count: 42, enabled: true, items: ["a", "b"], nested: { value: "test" } };
    expect(parseTomlSafe(stringifyToml(source))).toEqual(source);
    expect(parseTomlSafe("date = 2026-09-07T10:30:00Z")?.date).toBeInstanceOf(Date);
    expect(parseTomlSafe("broken = [")).toBeNull();
  });

  it("replaces Node inspection lookup without executing code or changing parser results", () => {
    const source = adaptBrowserDependency(readFileSync(parserPath, "utf8"), parserPath);
    expect(source).not.toContain('eval("require');
    const module = { exports: {} };
    runInNewContext(source, { module, require: createRequire(parserPath), Symbol, BigInt, global: { BigInt } });
    const Parser = module.exports;
    const parser = new Parser();
    parser.parse('value = 9223372036854775807\nlabel = "中文"');
    const result = parser.finish();
    expect(String(result.value)).toBe("9223372036854775807");
    expect(result.label).toBe("中文");
  });

  it("removes the disabled experimental script execution sink and returns a failure", async () => {
    const source = adaptBrowserDependency(readFileSync(controllerPath, "utf8"), controllerPath);
    expect(source).not.toContain("const asyncFunction = eval(");
    const start = source.indexOf("async executeJavascript(");
    const end = source.indexOf("\n\t/**", start);
    const controller = runInNewContext(`({ ${source.slice(start, end)} })`);
    const result = await controller.executeJavascript("throw new Error('script must never run')", { aborted: false });
    expect(result.success).toBe(false);
    expect(result.message).toContain("Arbitrary JavaScript execution is disabled in lml-tool");
  });

  it("fails on an upstream change instead of silently skipping the fix", () => {
    expect(() => adaptBrowserDependency("changed distribution", parserPath)).toThrow("needs review");
    expect(() => adaptBrowserDependency("changed distribution", controllerPath)).toThrow("needs review");
    expect(() => assertBrowserDependencyVersion("@iarna/toml", "3.0.0", "2.2.5")).toThrow("needs review");
    expect(adaptBrowserDependency("ignored virtual wrapper", "\0" + parserPath + "?commonjs-module")).toBeNull();
    expect(adaptBrowserDependency("const untouched = true", "/src/app.ts")).toBeNull();
  });
});

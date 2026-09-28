import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import process from "node:process";
import path from "node:path";
import { generate, parseDto } from "../scripts/generate-ipc-types.mjs";

describe("limited Rust IPC DTO generator", () => {
  it("keeps the checked-in contract identical to the selected Rust DTOs", async () => {
    const root = process.cwd();
    const checkedIn = await readFile(path.join(root, "src/lib/generated/ipc-types.ts"), "utf8");
    expect(checkedIn.replaceAll("\r\n", "\n")).toBe(await generate(root));
  });
  it("matches serde camelCase, private fields and nullable Option semantics", () => {
    expect(
      parseDto(
        `#[derive(Clone, Serialize)]
      #[serde(rename_all = "camelCase")]
      pub struct Progress { pub downloaded_bytes: usize, total: Option<u64>, active: bool, }`,
        "Progress",
      ),
    ).toBe(
      'export interface Progress {\n  "downloadedBytes": number;\n  "total": number | null;\n  "active": boolean;\n}',
    );
  });
  it("preserves required output fields when serde supplies deserialization defaults", () => {
    const result = parseDto(
      '#[derive(Serialize)] pub struct Legacy { #[serde(default = "default_application")] application: String, #[serde(default)] original_path: Option<String> }',
      "Legacy",
    );
    expect(result).toContain('"application": string;');
    expect(result).toContain('"original_path": string | null;');
  });
  it("matches serde unit-variant snake_case including adjacent capitals", () => {
    expect(
      parseDto(
        `#[derive(Debug, Serialize)] #[serde(rename_all = "snake_case")]
      pub enum State { CancelRequested, HTTPError, Done }`,
        "State",
      ),
    ).toBe('export type State = "cancel_requested" | "h_t_t_p_error" | "done";');
  });
  it("ignores comments and literal examples when finding a DTO", () => {
    expect(
      parseDto(
        `const EXAMPLE: &str = r#"pub struct Draft { bad: Nope }"#;
      /* pub struct Draft {} /* nested */ */
      #[derive(Serialize)] pub struct Draft { // comment
        text: String, /* text */
      }`,
        "Draft",
      ),
    ).toContain('"text": string;');
  });
  it("resolves only explicitly selected named DTOs", () => {
    expect(
      parseDto("#[derive(Serialize)] pub struct Wrapper { value: Option<State> }", "Wrapper", new Set(["State"])),
    ).toContain('"value": State | null;');
    expect(() => parseDto("#[derive(Serialize)] pub struct Wrapper { value: Other }", "Wrapper")).toThrow(
      "Unsupported Rust DTO type",
    );
  });
  it("supports vectors of primitives and selected DTOs without accepting arbitrary generics", () => {
    expect(
      parseDto(
        "#[derive(Serialize)] pub struct Tools { names: Vec<String>, entries: Vec<Entry> }",
        "Tools",
        new Set(["Entry"]),
      ),
    ).toContain('"entries": Entry[];');
    expect(() => parseDto("#[derive(Serialize)] pub struct Tools { entries: Vec<Unknown> }", "Tools")).toThrow(
      "Unsupported Rust DTO type",
    );
  });
  it.each([
    "#[derive(Serialize)] #[serde(deny_unknown_fields)] pub struct Draft { text: String }",
    '#[derive(Serialize)] #[serde(rename_all = "kebab-case")] pub struct Draft { text: String }',
    '#[derive(Serialize)] pub struct Draft { #[serde(skip_serializing_if = "Option::is_none")] text: Option<String> }',
    "#[derive(Serialize)] pub struct Draft { text: Vec<Unknown> }",
    "#[derive(Serialize)] pub struct Draft<T> { text: T }",
    "#[derive(Serialize)] pub enum Draft { Text(String) }",
    "#[derive(Serialize)] pub enum Draft { Text = 1 }",
    "#[derive(Serialize)] #[cfg(windows)] pub struct Draft { text: String }",
    "pub struct Draft { text: String }",
    "#[derive(Serialize, CustomMacro)] pub struct Draft { text: String }",
    "#[derive(Serialize)] pub struct Draft { text: constructor }",
    "#[cfg(windows)] mod nested { #[derive(Serialize)] pub struct Draft { text: String } }",
  ])("fails closed for unsupported contracts: %s", (source) => {
    expect(() => parseDto(source, "Draft")).toThrow();
  });
  it("rejects duplicate declarations and duplicate serialized names", () => {
    expect(() =>
      parseDto(
        "#[derive(Serialize)] pub struct Draft { text: String } #[derive(Serialize)] pub struct Draft { text: String }",
        "Draft",
      ),
    ).toThrow("exactly one");
    expect(() => parseDto("#[derive(Serialize)] pub struct Draft { text: String, text: String }", "Draft")).toThrow(
      "duplicate serialized",
    );
  });
});

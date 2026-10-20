import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { format, resolveConfig } from "prettier";

export const DTO_SOURCES = [
  [
    "src-tauri/src/commands/materials/dto.rs",
    [
      "MaterialRef",
      "MaterialItem",
      "MaterialCollection",
      "MaterialSearchRequest",
      "MaterialSearchResult",
      "MaterialExportRequest",
      "MaterialProgress",
      "MaterialExportResult",
      "MaterialImageSearchRequest",
      "MaterialImage",
      "MaterialImageSearchResult",
      "MaterialImageExportRequest",
      "MaterialImageRef",
      "MaterialImageProgress",
      "MaterialLogoRef",
      "MaterialLogo",
      "MaterialLogoSource",
      "MaterialLogoSearchRequest",
      "MaterialLogoSearchResult",
      "MaterialLogoPrepared",
    ],
  ],
  [
    "src-tauri/src/agent_trace/dto.rs",
    [
      "TraceTokens",
      "TraceSource",
      "TraceSession",
      "TraceCatalog",
      "TraceTurn",
      "TraceEvent",
      "TraceTool",
      "TraceResourceTouch",
      "TraceResource",
      "TraceResources",
      "TraceUsage",
      "TraceToolGroup",
      "TraceModelUsage",
      "TraceDiagnostics",
      "TraceSummary",
      "TraceAnalysis",
      "TracePageRequest",
      "TraceEventPage",
      "TraceToolPage",
      "TraceUsagePage",
      "TraceEvidence",
      "TracePrice",
      "TracePriceRate",
      "TracePriceStatus",
      "TracePricePolicy",
      "TracePriceBinding",
      "TracePricingBucket",
      "TraceExplorerRequest",
      "TraceSpan",
      "TraceMoment",
      "TraceTimeBucket",
      "TraceExplorer",
      "TraceFinding",
      "TraceDurationGroup",
      "TraceContextSource",
      "TraceInsights",
      "TraceAgentInterval",
      "TraceAgentNode",
      "TraceAgentEdge",
      "TraceFamily",
      "TraceReviewRequest",
      "TraceReviewEvidence",
      "TraceReviewFinding",
      "TraceReviewNative",
      "TraceReviewRules",
      "TraceReviewSnapshot",
      "TraceReviewPacket",
      "TraceReviewReport",
      "TraceReviewStep",
    ],
  ],
  [
    "src-tauri/src/toolchain/workbench/dto.rs",
    [
      "WorkbenchInstance",
      "WorkbenchTool",
      "WorkbenchIssue",
      "WorkbenchFact",
      "WorkbenchInstallationCheck",
      "WorkbenchPath",
      "WorkbenchScan",
      "WorkbenchActionRequest",
      "WorkbenchPlan",
      "WorkbenchOperation",
      "WorkbenchSource",
      "WorkbenchDownloadTest",
      "WorkbenchConfigPlan",
      "WorkbenchConfigBackup",
      "WorkbenchCustomSource",
      "WorkbenchCustomSourceRequest",
    ],
  ],
  ["src-tauri/src/native_runtime.rs", ["ProcessResources"]],
  ["src-tauri/src/native_changes.rs", ["NativeChange"]],
  [
    "src-tauri/src/task_manager.rs",
    [
      "TaskError",
      "TaskKind",
      "TaskState",
      "TaskSnapshot",
      "TaskDiagnosticsStatus",
      "TaskResourceUsage",
      "TaskResourceReport",
    ],
  ],
  ["src-tauri/src/commands/nlp.rs", ["DownloadProgress"]],
  ["src-tauri/src/commands/nlp_embedding.rs", ["EmbeddingDownload"]],
  ["src-tauri/src/commands/nlp_embedding_hub.rs", ["EmbeddingHubPreview", "EmbeddingHubRequest"]],
];
const OUTPUT = "src/lib/generated/ipc-types.ts";

// This is deliberately a small DTO grammar, not a general-purpose Rust parser.
// Mask comments/literals before locating declarations so examples cannot become contracts.
function maskRust(source, maskStrings = true) {
  let result = "";
  let index = 0;
  const blank = (value) => value.replace(/[^\r\n]/g, " ");
  while (index < source.length) {
    const tail = source.slice(index);
    let end;
    if (tail.startsWith("//")) {
      end = source.indexOf("\n", index);
      if (end < 0) end = source.length;
    } else if (tail.startsWith("/*")) {
      let depth = 1;
      end = index + 2;
      while (depth && end < source.length) {
        if (source.slice(end, end + 2) === "/*") {
          depth++;
          end += 2;
        } else if (source.slice(end, end + 2) === "*/") {
          depth--;
          end += 2;
        } else end++;
      }
      if (depth) throw new Error("Unterminated Rust comment");
    } else {
      const raw = tail.match(/^(?:br|r)(#*)"/);
      const character = tail.match(/^'(?:\\(?:u\{[0-9a-fA-F]+\}|x[0-9a-fA-F]{2}|.)|[^'\\\r\n])'/u);
      if (raw) {
        const terminator = `"${raw[1]}`;
        end = source.indexOf(terminator, index + raw[0].length);
        if (end < 0) throw new Error("Unterminated Rust raw string");
        end += terminator.length;
      } else if (tail.startsWith('"') || tail.startsWith('b"')) {
        end = index + (tail.startsWith('b"') ? 2 : 1);
        while (end < source.length && source[end] !== '"') {
          if (source[end] === "\\") end++;
          end++;
        }
        if (end === source.length) throw new Error("Unterminated Rust string");
        end++;
      } else if (character) end = index + character[0].length;
      if (end !== undefined) {
        result += maskStrings ? blank(source.slice(index, end)) : source.slice(index, end);
        index = end;
        continue;
      }
    }
    if (end !== undefined) {
      result += blank(source.slice(index, end));
      index = end;
    } else result += source[index++];
  }
  return result;
}

function attributesBefore(source, masked, position) {
  const attributes = [];
  let cursor = position;
  while (cursor > 0) {
    while (cursor > 0 && /\s/.test(masked[cursor - 1])) cursor--;
    if (masked[cursor - 1] !== "]") break;
    let start = cursor - 1;
    let depth = 1;
    while (start > 0 && depth) {
      start--;
      if (masked[start] === "]") depth++;
      else if (masked[start] === "[") depth--;
    }
    if (depth || masked[start - 1] !== "#") throw new Error("Unsupported DTO attribute syntax");
    attributes.unshift(maskRust(source.slice(start + 1, cursor - 1), false).trim());
    cursor = start - 1;
  }
  return attributes;
}

function parseAttributes(attributes, name) {
  let serialized = false;
  let renameAll = null;
  const allowedDerives = new Set([
    "Serialize",
    "serde::Serialize",
    "Deserialize",
    "serde::Deserialize",
    "Clone",
    "Copy",
    "Debug",
    "PartialEq",
    "Eq",
    "Hash",
    "Default",
  ]);
  for (const attribute of attributes) {
    const derive = attribute.match(/^derive\s*\(\s*([\w\s,:]+)\s*\)$/);
    if (derive) {
      for (const trait of derive[1]
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean)) {
        if (!allowedDerives.has(trait)) throw new Error(`${name}: unsupported derive ${trait}`);
        if (trait === "Serialize" || trait === "serde::Serialize") serialized = true;
      }
      continue;
    }
    const rename = attribute.match(/^serde\s*\(\s*rename_all\s*=\s*"(camelCase|snake_case)"\s*\)$/);
    if (rename && renameAll === null) {
      renameAll = rename[1];
      continue;
    }
    throw new Error(`${name}: unsupported attribute #[${attribute}]`);
  }
  if (!serialized) throw new Error(`${name}: Serialize derive is required`);
  return renameAll;
}

function serializedName(name, renameAll, kind) {
  if (!renameAll) return name;
  if (kind === "struct") {
    if (!/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(name)) throw new Error(`Unsupported Rust field casing: ${name}`);
    return renameAll === "snake_case" ? name : name.replace(/_([a-z0-9])/g, (_, letter) => letter.toUpperCase());
  }
  if (!/^[A-Z][a-zA-Z0-9]*$/.test(name)) throw new Error(`Unsupported Rust variant casing: ${name}`);
  // Serde's unit-variant snake_case inserts a separator before every uppercase letter.
  if (renameAll === "snake_case")
    return name.replace(/[A-Z]/g, (letter, offset) => `${offset ? "_" : ""}${letter.toLowerCase()}`);
  return name[0].toLowerCase() + name.slice(1);
}

function typeScriptType(rustType, knownNames) {
  const type = rustType.replace(/\s+/g, "");
  const primitive = {
    String: "string",
    bool: "boolean",
    u8: "number",
    u16: "number",
    u32: "number",
    u64: "number",
    usize: "number",
    i8: "number",
    i16: "number",
    i32: "number",
    i64: "number",
    isize: "number",
    f32: "number",
    f64: "number",
  };
  if (Object.hasOwn(primitive, type)) return primitive[type];
  const optional = type.match(/^Option<([A-Za-z_][A-Za-z0-9_]*)>$/);
  if (optional) return `${typeScriptType(optional[1], knownNames)} | null`;
  const vector = type.match(/^Vec<([A-Za-z_][A-Za-z0-9_]*)>$/);
  if (vector) return `${typeScriptType(vector[1], knownNames)}[]`;
  if (knownNames.has(type)) return type;
  throw new Error(`Unsupported Rust DTO type: ${rustType}`);
}

export function parseDto(source, name, knownNames = new Set([name])) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error("Invalid DTO name");
  const masked = maskRust(source);
  const declarations = [...masked.matchAll(new RegExp(`\\bpub\\s+(struct|enum)\\s+${name}\\b`, "g"))];
  if (declarations.length !== 1) throw new Error(`${name}: expected exactly one public DTO declaration`);
  const declaration = declarations[0];
  let enclosingBraces = 0;
  for (const character of masked.slice(0, declaration.index)) {
    if (character === "{") enclosingBraces++;
    else if (character === "}") enclosingBraces--;
  }
  if (enclosingBraces !== 0) throw new Error(`${name}: DTO must be declared at file scope`);
  const kind = declaration[1];
  const renameAll = parseAttributes(attributesBefore(source, masked, declaration.index), name);
  let start = declaration.index + declaration[0].length;
  while (/\s/.test(masked[start] ?? "") && start < masked.length) start++;
  if (masked[start] !== "{") throw new Error(`${name}: only non-generic braced DTOs are supported`);
  let end = start + 1;
  let depth = 1;
  while (depth && end < masked.length) {
    if (masked[end] === "{") depth++;
    else if (masked[end] === "}") depth--;
    end++;
  }
  if (depth) throw new Error(`${name}: unclosed DTO body`);
  const body = maskRust(source.slice(start + 1, end - 1), false).trim();
  const items = body.split(",");
  if (items.at(-1)?.trim() === "") items.pop();
  if (!items.length || items.some((item) => !item.trim())) throw new Error(`${name}: empty DTO items are unsupported`);
  const names = new Set();
  const fields = items.map((item) => {
    const match =
      kind === "struct"
        ? item
            // Deserialization defaults do not change the serialized field type.
            .replace(/#\[serde\(default(?:\s*=\s*"[A-Za-z_][A-Za-z0-9_:]*")?\)\]\s*/g, "")
            .trim()
            .match(
              /^(?:pub\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*:\s*([A-Za-z_][A-Za-z0-9_]*(?:\s*<\s*[A-Za-z_][A-Za-z0-9_]*\s*>)?)$/,
            )
        : item.trim().match(/^([A-Za-z_][A-Za-z0-9_]*)$/);
    if (!match) throw new Error(`${name}: unsupported DTO member ${item.trim()}`);
    const wireName = serializedName(match[1], renameAll, kind);
    if (names.has(wireName)) throw new Error(`${name}: duplicate serialized member ${wireName}`);
    names.add(wireName);
    return kind === "struct"
      ? `  ${JSON.stringify(wireName)}: ${typeScriptType(match[2], knownNames)};`
      : JSON.stringify(wireName);
  });
  return kind === "struct"
    ? `export interface ${name} {\n${fields.join("\n")}\n}`
    : `export type ${name} = ${fields.join(" | ")};`;
}

export async function generate(root) {
  const knownNames = new Set(DTO_SOURCES.flatMap(([, names]) => names));
  const declarations = [];
  for (const [sourcePath, names] of DTO_SOURCES) {
    const source = await readFile(path.join(root, sourcePath), "utf8");
    for (const name of names) declarations.push(`// Source: ${sourcePath}\n${parseDto(source, name, knownNames)}`);
  }
  const header =
    "// Generated by npm run ipc:generate. Do not edit.\n// Supported DTO subset only; unknown Rust/serde patterns fail generation.\n// Rust integers serialize as JS numbers: keep identifiers/counts <= Number.MAX_SAFE_INTEGER.\n\n";
  const formatting = await resolveConfig(path.join(root, OUTPUT));
  return format(header + declarations.join("\n\n") + "\n", { ...formatting, parser: "typescript" });
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--check") || args.length > 1)
    throw new Error("Usage: node scripts/generate-ipc-types.mjs [--check]");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const output = await generate(root);
  const target = path.join(root, OUTPUT);
  if (args.includes("--check")) {
    const current = await readFile(target, "utf8").catch((error) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (current?.replaceAll("\r\n", "\n") !== output)
      throw new Error(`${OUTPUT} is stale. Run npm run ipc:generate and review the contract diff.`);
    console.log("IPC DTO contract is current.");
  } else {
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, output, "utf8");
    console.log(`Generated ${OUTPUT}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

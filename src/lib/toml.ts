import parse from "@iarna/toml/parse-string.js";
import stringify from "@iarna/toml/stringify.js";
import type * as TOML from "@iarna/toml";

/** 从 TOML 字符串解析为 JS 对象，失败返回 null */
export function parseTomlSafe(str: string): Record<string, unknown> | null {
  if (!str || !str.trim()) return {};
  try {
    return parse(str) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** 将 JS 对象序列化为 TOML 字符串 */
export function stringifyToml(obj: unknown): string {
  try {
    return stringify(obj as TOML.JsonMap);
  } catch (e) {
    throw new Error(`序列化 TOML 失败: ${String(e)}`, { cause: e });
  }
}

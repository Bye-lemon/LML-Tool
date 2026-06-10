/**
 * Pure TOML parse/stringify helpers (no CodeMirror / DOM).
 */
import * as TOML from "@iarna/toml";

/** 从 TOML 字符串解析为 JS 对象，失败返回 null */
export function parseTomlSafe(str) {
  if (!str || !str.trim()) return {};
  try {
    return TOML.parse(str);
  } catch {
    return null;
  }
}

/** 将 JS 对象序列化为 TOML 字符串 */
export function stringifyToml(obj) {
  try {
    return TOML.stringify(obj);
  } catch (e) {
    throw new Error("序列化 TOML 失败: " + String(e));
  }
}

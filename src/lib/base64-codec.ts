/** Strict RFC 4648 parsing; whitespace is permitted, mixed alphabets and bad padding are rejected. */
export function normalizeBase64Payload(raw: string): string {
  const value = raw.replace(/\s/g, "");
  if (!value) return "";
  if (/[^A-Za-z0-9+/_=-]/.test(value)) throw new Error("Base64 含非法字符");
  if (/[+/]/.test(value) && /[-_]/.test(value)) throw new Error("不能混用标准与 URL-safe Base64 字符");
  const match = value.match(/^([A-Za-z0-9+/_-]*)(={0,2})$/);
  if (!match) throw new Error("Base64 填充只能在末尾出现，最多两个等号");
  const body = match[1].replace(/-/g, "+").replace(/_/g, "/");
  const remainder = body.length % 4;
  if (remainder === 1) throw new Error("Base64 长度无效");
  const needed = (4 - remainder) % 4;
  if (match[2] && match[2].length !== needed) throw new Error("Base64 填充长度不正确");
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const last = alphabet.indexOf(body.at(-1) ?? "");
  if ((remainder === 2 && (last & 15) !== 0) || (remainder === 3 && (last & 3) !== 0))
    throw new Error("Base64 末尾填充位非零，内容不是规范编码");
  return body + "=".repeat(needed);
}
export function formatBase64Payload(standard: string, urlSafe: boolean, padding: boolean): string {
  let result = urlSafe ? standard.replace(/\+/g, "-").replace(/\//g, "_") : standard;
  if (!padding) result = result.replace(/=+$/, "");
  return result;
}
export function encodeUtf8Base64(text: string, urlSafe = false, padding = true): string {
  const bytes = new TextEncoder().encode(text);
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 8192) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
  return formatBase64Payload(btoa(chunks.join("")), urlSafe, padding);
}
export function decodeUtf8Base64(encoded: string): string {
  const normalized = normalizeBase64Payload(encoded);
  const raw = atob(normalized);
  const bytes = Uint8Array.from(raw, (char) => char.charCodeAt(0));
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("解码结果不是有效 UTF-8 文本；请使用文件解码");
  }
}

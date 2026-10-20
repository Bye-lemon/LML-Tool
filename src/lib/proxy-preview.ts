import type { BypassProfileDto } from "@/lib/tauri-commands";

/** Match the native merge order and exact-pattern deduplication. */
export function proxyOverridePreview(
  profiles: Pick<BypassProfileDto, "profile_id" | "entries">[],
  selectedIds: string[],
  local: boolean,
): string {
  const patterns = new Set<string>();
  for (const id of selectedIds) {
    for (const entry of profiles.find((profile) => profile.profile_id === id.trim())?.entries ?? []) {
      patterns.add(entry.pattern);
    }
  }
  return [...patterns, ...(local ? ["<local>"] : [])].join(";");
}
export function setupScriptAddressError(value: string): string | null {
  if (
    Array.from(value).some((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || (code >= 127 && code <= 159);
    })
  )
    return "脚本地址不能包含控制字符";
  if (!/^https?:\/\//i.test(value.trim())) return "请输入完整的 HTTP 或 HTTPS 脚本地址";
  try {
    const url = new URL(value.trim());
    if (!["http:", "https:"].includes(url.protocol) || !url.hostname) return "脚本地址仅支持 HTTP 或 HTTPS";
    if (url.username || url.password) return "脚本地址不支持内嵌账号密码";
    return null;
  } catch {
    return "请输入完整的 HTTP 或 HTTPS 脚本地址";
  }
}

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

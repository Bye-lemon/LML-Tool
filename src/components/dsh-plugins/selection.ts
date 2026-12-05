import type { PluginRow } from "@/types/dsh-plugins";

/** 勾选集合 + 版本选择的一致性规则：版本选择只对勾选中的插件有意义。 */

export function toggleSelection(selected: Set<string>, name: string): Set<string> {
  const next = new Set(selected);
  if (next.has(name)) next.delete(name);
  else next.add(name);
  return next;
}

/** 取消勾选时丢掉它的版本选择，避免"未勾选却仍指定了版本"。 */
export function forgetTarget(targets: Record<string, string>, name: string): Record<string, string> {
  if (!(name in targets)) return targets;
  const next = { ...targets };
  delete next[name];
  return next;
}

/** 取消全选同时放弃所有版本选择；全选不覆盖手选的版本。 */
export function selectAll(rows: PluginRow[], checked: boolean): Set<string> {
  if (!checked) return new Set();
  return new Set(rows.filter((row) => row.state === "outdated").map((row) => row.name));
}

/** 只保留仍然勾选着的版本选择，提交时用。 */
export function commitTargets(targets: Record<string, string>, selected: Set<string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, version] of Object.entries(targets)) {
    if (selected.has(name)) out[name] = version;
  }
  return out;
}

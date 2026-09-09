import { createTwoFilesPatch } from "diff";
import type { DiffPart } from "@/lib/nlp-diff";

/** Patch generation always uses exact input, independent of display filters. */
export function createTextPatch(before: string, after: string, context = 3) {
  if (before.length > 64000 || after.length > 64000) throw new Error("Patch 每侧最多支持 64,000 个 UTF-16 单元。");
  const patch = createTwoFilesPatch("before.txt", "after.txt", before, after, undefined, undefined, {
    context,
    timeout: 300,
    maxEditLength: 2000,
  });
  if (patch === undefined) throw new Error("差异过大，Patch 生成已停止。请缩小文本范围。");
  return patch;
}

export function visibleDiffWhitespace(text: string) {
  return text.replace(/ /g, "·").replace(/\t/g, "⇥\t").replace(/\r/g, "␍").replace(/\n/g, "↵\n");
}

export function diffChangeGroups(parts: DiffPart[]) {
  const groups: { index: number; deleted: number; inserted: number }[] = [];
  for (let index = 0; index < parts.length; index++) {
    if (parts[index].kind === "equal") continue;
    const group = { index, deleted: 0, inserted: 0 };
    while (index < parts.length && parts[index].kind !== "equal") {
      if (parts[index].kind === "delete") group.deleted += parts[index].count;
      else group.inserted += parts[index].count;
      index++;
    }
    groups.push(group);
  }
  return groups;
}

import { diffLines } from "diff";

export type SshDiffKind = "add" | "remove" | "context";

export interface SshDiffLine {
  kind: SshDiffKind;
  text: string;
}

export interface SshDiffPreview {
  lines: SshDiffLine[];
  added: number;
  removed: number;
  truncated: boolean;
}

/** 行级差异，只用于保存前的变更预览；大文件由调用方跳过。 */
export function buildSshDiffPreview(before: string, after: string, maxLines = 400): SshDiffPreview {
  const parts = diffLines(before, after);
  const lines: SshDiffLine[] = [];
  let added = 0;
  let removed = 0;
  let total = 0;

  for (const part of parts) {
    if (part.value === "") continue;
    const partLines = part.value.split("\n");
    if (partLines.length > 1 && partLines[partLines.length - 1] === "") partLines.pop();

    for (const text of partLines) {
      const kind: SshDiffKind = part.added ? "add" : part.removed ? "remove" : "context";
      if (kind === "add") added += 1;
      else if (kind === "remove") removed += 1;
      total += 1;
      if (lines.length < maxLines) lines.push({ kind, text });
    }
  }

  return { lines, added, removed, truncated: total > maxLines };
}

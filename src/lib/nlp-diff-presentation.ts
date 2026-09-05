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

export const DIFF_EXAMPLES = [
  {
    label: "Prompt 调整",
    before: "你是一名客服助手。\n请简短回答用户问题。\n遇到未知问题时自行推断。",
    after: "你是一名客服助手。\n请用中文，在 100 字内回答用户问题。\n遇到未知问题时说明不确定，并请求补充信息。",
    granularity: "line" as const,
  },
  {
    label: "代码与空白",
    before: 'function greet(name) {\r\n  return "Hello, " + name;\r\n}\r\n',
    after: 'function greet(name = "world") {\n\treturn `Hello, ${name}!`;\n}\n',
    granularity: "word" as const,
  },
  {
    label: "Unicode 清洗",
    before: "ＡＢＣ　Cafe\u0301\n你好\u200b 👨‍👩‍👧‍👦",
    after: "ABC Café\n你好 👨‍👩‍👧‍👦",
    granularity: "character" as const,
  },
];

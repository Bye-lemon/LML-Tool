export type CleaningKind =
  | "html"
  | "newlines"
  | "bom"
  | "zeroWidth"
  | "nfkc"
  | "spaces"
  | "trim"
  | "blankLines"
  | "punctuation"
  | "deduplicateLines";
export type CleaningStep = { kind: CleaningKind; enabled: boolean };
export const CLEANING_LABELS: Record<CleaningKind, string> = {
  html: "提取 HTML 文本",
  newlines: "统一换行为 LF",
  bom: "去除开头 BOM",
  zeroWidth: "移除指定零宽字符",
  nfkc: "NFKC 规范化",
  spaces: "合并横向空白",
  trim: "清理行首尾空白",
  blankLines: "合并连续空行",
  punctuation: "中文标点转半角",
  deduplicateLines: "去除重复非空行",
};
export const CLEANING_HINTS: Record<CleaningKind, string> = {
  html: "提取文本与段落，去除脚本和样式；HTML 实体会解码。",
  newlines: "将 CRLF、CR 和 Unicode 行/段分隔符统一为 LF。",
  bom: "仅删除文本开头的 U+FEFF，保留正文中的字符。",
  zeroWidth: "移除 U+200B、U+2060、U+FEFF；保留 ZWJ / ZWNJ，避免破坏 emoji 与连字。",
  nfkc: "兼容性规范化：全角、连字等可能合并为普通字符。",
  spaces: "将制表符、不换行空格等横向空白合并为空格。",
  trim: "删除每行开头和结尾的空白，可能改变代码缩进。",
  blankLines: "连续三次及以上换行合并为两次，保留段落间空行。",
  punctuation: "转换常见中文逗号、句号、引号等标点。",
  deduplicateLines: "保留非空行第一次出现的位置；按整行精确比较。",
};
export const DEFAULT_CLEANING_STEPS: CleaningStep[] = Object.keys(CLEANING_LABELS).map((kind) => ({
  kind: kind as CleaningKind,
  enabled: false,
}));
export const CLEANING_RECIPES: { id: string; label: string; description: string; kinds: CleaningKind[] }[] = [
  {
    id: "whitespace",
    label: "基础空白整理",
    description: "统一换行与空白，保留正文字符和标点。",
    kinds: ["bom", "newlines", "spaces", "trim", "blankLines"],
  },
  {
    id: "web",
    label: "网页正文提取",
    description: "提取 HTML 正文后整理段落，便于建立语料。",
    kinds: ["html", "bom", "newlines", "spaces", "trim", "blankLines"],
  },
  {
    id: "search",
    label: "搜索匹配准备",
    description: "规范全半角、移除指定零宽字符，便于检索对齐。",
    kinds: ["bom", "newlines", "zeroWidth", "nfkc", "spaces", "trim", "blankLines"],
  },
  {
    id: "lines",
    label: "逐行列表去重",
    description: "整理行首尾后精确去重，保持首次出现的顺序。",
    kinds: ["bom", "newlines", "trim", "deduplicateLines", "blankLines"],
  },
];
export const CLEANING_SAMPLE =
  "\uFEFF<p>  ＡＩ　工具箱 &amp; NLP  </p>\r\n<p>清理\u200B隐形字符，保留 emoji 👩‍💻。<br>  第二行   文本 </p>";
export function stepsForRecipe(kinds: CleaningKind[]): CleaningStep[] {
  return [
    ...kinds.map((kind) => ({ kind, enabled: true })),
    ...DEFAULT_CLEANING_STEPS.filter((step) => !kinds.includes(step.kind)).map((step) => ({ ...step })),
  ];
}
export function serializeCleaningRecipe(steps: CleaningStep[]): string {
  return JSON.stringify({ version: 1, steps }, null, 2);
}
export function parseCleaningRecipe(input: string): CleaningStep[] {
  if (input.length > 16384) throw new Error("配方 JSON 最多 16,384 个字符。");
  let value: unknown;
  try {
    value = JSON.parse(input);
  } catch {
    throw new Error("配方不是有效的 JSON。");
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("配方必须是包含 version 和 steps 的对象。");
  const recipe = value as Record<string, unknown>;
  if (recipe.version !== 1 || Object.keys(recipe).some((key) => !["version", "steps"].includes(key)))
    throw new Error("仅支持 version: 1 的清洗配方，允许字段为 version 和 steps。");
  if (!Array.isArray(recipe.steps) || recipe.steps.length > DEFAULT_CLEANING_STEPS.length)
    throw new Error("steps 必须是步骤数组，且不能超过可用步骤数。");
  const seen = new Set<string>();
  const steps: CleaningStep[] = recipe.steps.map((value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error("每个步骤必须包含 kind 和 enabled。");
    const step = value as Record<string, unknown>;
    if (
      typeof step.kind !== "string" ||
      !Object.hasOwn(CLEANING_LABELS, step.kind) ||
      typeof step.enabled !== "boolean" ||
      Object.keys(step).some((key) => !["kind", "enabled"].includes(key))
    )
      throw new Error("步骤名称、启用状态或字段无效。");
    if (seen.has(step.kind)) throw new Error(`步骤 ${step.kind} 重复，请通过排序调整顺序。`);
    seen.add(step.kind);
    return { kind: step.kind as CleaningKind, enabled: step.enabled };
  });
  return [...steps, ...DEFAULT_CLEANING_STEPS.filter((step) => !seen.has(step.kind)).map((step) => ({ ...step }))];
}
export function cleanText(input: string, steps: CleaningStep[]) {
  if (input.length > 65536) throw new Error("清洗输入最多 65,536 个 UTF-16 单元。");
  let text = input;
  const reports = [];
  for (const step of steps.filter((item) => item.enabled)) {
    const before = text;
    let changes = 0;
    const replace = (expression: RegExp, replacement: string | ((match: string) => string)) => {
      text = text.replace(expression, (match) => {
        const result = typeof replacement === "string" ? replacement : replacement(match);
        if (result !== match) changes++;
        return result;
      });
    };
    switch (step.kind) {
      case "newlines":
        replace(/\r\n|\r|\u2028|\u2029/g, "\n");
        break;
      case "bom":
        replace(/^\uFEFF+/u, "");
        break;
      case "zeroWidth":
        replace(/[\u200B\u2060\uFEFF]/gu, "");
        break;
      case "deduplicateLines": {
        const seen = new Set<string>();
        text = text
          .split("\n")
          .filter((line) => {
            if (!line.trim()) return true;
            if (seen.has(line)) {
              changes++;
              return false;
            }
            seen.add(line);
            return true;
          })
          .join("\n");
        break;
      }
      case "html": {
        // Inert template parsing never mounts supplied markup into the live document.
        const template = document.createElement("template");
        template.innerHTML = text;
        template.content.querySelectorAll("script,style,noscript,template").forEach((node) => node.remove());
        template.content.querySelectorAll("br").forEach((node) => node.replaceWith("\n"));
        template.content.querySelectorAll("p,div,li,h1,h2,h3,tr,section,article").forEach((node) => node.append("\n"));
        text = template.content.textContent ?? "";
        changes = Number(text !== before);
        break;
      }
      case "nfkc":
        text = text.normalize("NFKC");
        changes = Number(text !== before);
        break;
      case "spaces":
        replace(/[^\S\r\n]+/gu, " ");
        break;
      case "trim":
        replace(/^[^\S\r\n]+|[^\S\r\n]+$/gm, "");
        break;
      case "blankLines":
        replace(/(?:\r?\n){3,}/g, "\n\n");
        break;
      case "punctuation": {
        const mapping: Record<string, string> = {
          "，": ",",
          "。": ".",
          "！": "!",
          "？": "?",
          "：": ":",
          "；": ";",
          "（": "(",
          "）": ")",
          "“": '"',
          "”": '"',
          "‘": "'",
          "’": "'",
        };
        replace(/[，。！？：；（）“”‘’]/g, (char) => mapping[char]);
        break;
      }
    }
    reports.push({ kind: step.kind, before, after: text, changes, delta: text.length - before.length });
  }
  return { text, reports };
}

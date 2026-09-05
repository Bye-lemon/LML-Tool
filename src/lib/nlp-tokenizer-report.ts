import type { TokenizerInfo, TokenResult } from "@/types/nlp";

export const TOKENIZER_TEXT_EXAMPLES = [
  { label: "中文", text: "南京市长江大桥。研究生命的起源。\n中文分词的边界，与语言模型的 Token 边界有什么不同？" },
  {
    label: "代码",
    text: "async function fetchUser(userId: number) {\n  const response = await fetch(`/api/users/${userId}`);\n  return response.json();\n}\n// snake_case vs camelCase",
  },
  {
    label: "数字",
    text: "1 12 123 1234 12345 1234567890\n3.1415926535 1,000,000 -0.001 6.02e23\n2026-09-05 16:30:00 v1.2.3",
  },
  {
    label: "多语言",
    text: "你好，世界！\nHello, world!\nこんにちは、世界！\n안녕하세요, 세계!\nمرحبا بالعالم\nनमस्ते दुनिया",
  },
  { label: "空白与 Emoji", text: "Hello world\nHello  world\n\tHello\u00a0world\n👋 👨‍👩‍👧‍👦 👍🏽 🇨🇳\né e\u0301 ＡＢＣ ABC" },
  {
    label: "结构化文本",
    text: '{\n  "name": "分词实验",\n  "version": "1.0.0",\n  "items": [1, 2, 3],\n  "enabled": true\n}\n| 名称 | 数量 |\n| --- | --- |\n| Token | 128 |',
  },
] as const;

export type TokenizerComparisonRow = { model: string; result?: TokenResult; error?: string };
export function tokenizerReport(
  text: string,
  special: boolean,
  rows: TokenizerComparisonRow[],
  cached: TokenizerInfo[],
) {
  const chars = Array.from(text).length;
  const bytes = new TextEncoder().encode(text).length;
  return {
    version: 1,
    text,
    characters: chars,
    utf8Bytes: bytes,
    addSpecialTokens: special,
    models: rows.map((row) => ({
      model: row.model,
      algorithm: cached.find((item) => item.model === row.model)?.algorithm,
      revision: cached.find((item) => item.model === row.model)?.repository?.revision,
      ...(row.result
        ? {
            tokenCount: row.result.tokens.length,
            charactersPerToken: row.result.tokens.length ? chars / row.result.tokens.length : null,
            specialTokenCount: row.result.tokens.filter((token) => token.special).length,
            tokens: row.result.tokens,
            decoded: row.result.decoded,
          }
        : { error: row.error }),
    })),
  };
}

export function downloadNlpJson(filename: string, data: unknown) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

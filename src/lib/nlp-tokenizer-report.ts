import type { TokenizerInfo, TokenResult } from "@/types/nlp";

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

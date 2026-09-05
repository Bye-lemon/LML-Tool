import type { TokenPiece } from "@/types/nlp";

/** Preserve whitespace/normalization gaps without duplicating overlap gaps. */
export function tokenTextGaps(text: string, tokens: TokenPiece[]) {
  let end = 0;
  const before = tokens.map((token) => {
    if (token.special) return "";
    const gap = text.slice(end, Math.max(end, token.start));
    end = Math.max(end, token.end);
    return gap;
  });
  return { before, after: text.slice(end) };
}

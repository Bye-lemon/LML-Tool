/**
 * 轻量本地 Token 估算（仅用于 UI 即时预估，不代表模型实际计费）。
 * 规则：中英文混合按字符数粗估，取 chars / 4 的近似值，最小 1。
 */
export function estimateTokensLocal(text) {
  const chars = String(text || "").length;
  if (chars <= 0) return 0;
  return Math.max(1, Math.ceil(chars / 4));
}

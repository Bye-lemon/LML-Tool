export function normalizeMessages(messages) {
  // 只做防御性清洗，不改变原始顺序，避免多轮会话在同时间戳下被重排
  return Array.isArray(messages) ? messages.filter((m) => !!m && typeof m === "object") : [];
}

export function repairSelectedMessageId(messages, selectedMessageId) {
  const list = normalizeMessages(messages);
  if (!selectedMessageId) {
    return { selectedMessageId: null, repaired: false };
  }
  if (list.some((m) => m.id === selectedMessageId)) {
    return { selectedMessageId, repaired: false };
  }
  const latestAssistant = [...list].reverse().find((m) => m.role === "assistant");
  return { selectedMessageId: latestAssistant?.id || null, repaired: true };
}

export function escapeHtml(s: string): string {
  const div = document.createElement("div");
  div.textContent = s;
  return div.innerHTML;
}

export function titleWithHint(title: string, hint: string): string {
  const q = typeof hint === "string" && hint ? hint : "";
  return `${escapeHtml(title)}<abbr class="hint-trigger" title="${escapeHtml(q)}" aria-label="说明">?</abbr>`;
}

/** True when keyboard focus is inside a text-entry control or editable content. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  if (target.closest("input, textarea, select") !== null) return true;
  const editable = target.closest("[contenteditable]");
  if (!editable) return false;
  // HTML 规范中 contenteditable 是枚举值，大小写不敏感。
  return /^(?:|true|plaintext-only)$/i.test(editable.getAttribute("contenteditable") ?? "");
}

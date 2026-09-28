/** Business-state tests use the backing form control for direct change events.
 * Real pointer/keyboard interaction is covered by shadcn-controls and task-center. */
export function formControl(element: HTMLElement): HTMLElement {
  if (element.getAttribute("role") !== "combobox" || element.tagName !== "BUTTON") return element;
  let sibling = element.nextElementSibling;
  while (sibling) {
    if (sibling.matches("select[data-native-select]")) return sibling as HTMLSelectElement;
    sibling = sibling.nextElementSibling;
  }
  return element;
}

import { useVirtualizer, type PartialKeys, type ReactVirtualizerOptions } from "@tanstack/react-virtual";

/** Read the library's mutable instance at the boundary; compiled consumers receive a fresh snapshot. */
export function useVirtualizerSnapshot<TScrollElement extends Element, TItemElement extends Element>(
  options: PartialKeys<
    ReactVirtualizerOptions<TScrollElement, TItemElement>,
    "observeElementRect" | "observeElementOffset" | "scrollToFn"
  >,
) {
  "use no memo";
  // eslint-disable-next-line react-hooks/incompatible-library -- Intentionally uncompiled adapter snapshots TanStack Virtual's mutable range on every render.
  const virtualizer = useVirtualizer(options);
  return {
    virtualItems: virtualizer.getVirtualItems().map((item) => ({ ...item })),
    totalSize: virtualizer.getTotalSize(),
    measureElement: virtualizer.measureElement,
    scrollToIndex: virtualizer.scrollToIndex,
  };
}

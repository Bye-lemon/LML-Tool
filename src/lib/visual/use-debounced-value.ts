import { useEffect, useState } from "react";

/** Debounce a value for heavy preview recomputation. */
export function useDebouncedValue<T>(value: T, delayMs = 80): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}

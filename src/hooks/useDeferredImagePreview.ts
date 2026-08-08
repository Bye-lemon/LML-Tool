import { useEffect, useRef, useState } from "react";

export interface UseDeferredImagePreviewOptions {
  /** Debounce before scheduling rAF compute. Default 120ms (LookScanned pattern). */
  debounceMs?: number;
  /** When false, skip compute. Default true. */
  enabled?: boolean;
  /**
   * When enabled flips to false, clear cached result.
   * Set false for tab-gated analytics so revisiting a tab stays instant.
   * Default true (previous behavior).
   */
  clearOnDisable?: boolean;
  /**
   * Keep showing the previous result while deps recompute.
   * Default false — clear immediately so a new image never flashes stale analysis.
   */
  keepStaleWhileRevalidate?: boolean;
}

/**
 * Debounce + rAF deferred preview compute with generation cancellation.
 * Keeps slider state hot while heavy ImageData work runs off the render path.
 */
export function useDeferredImagePreview<T>(
  compute: () => T | null,
  deps: readonly unknown[],
  options?: UseDeferredImagePreviewOptions,
): { result: T | null; computing: boolean } {
  const debounceMs = options?.debounceMs ?? 120;
  const enabled = options?.enabled ?? true;
  const clearOnDisable = options?.clearOnDisable ?? true;
  const keepStaleWhileRevalidate = options?.keepStaleWhileRevalidate ?? false;
  const [result, setResult] = useState<T | null>(null);
  const [computing, setComputing] = useState(false);
  const genRef = useRef(0);
  const computeRef = useRef(compute);
  computeRef.current = compute;

  useEffect(() => {
    if (!enabled) {
      genRef.current += 1;
      if (clearOnDisable) setResult(null);
      setComputing(false);
      return;
    }

    setComputing(true);
    if (!keepStaleWhileRevalidate) setResult(null);
    const gen = ++genRef.current;
    const timer = window.setTimeout(() => {
      requestAnimationFrame(() => {
        if (gen !== genRef.current) return;
        try {
          const next = computeRef.current();
          if (gen !== genRef.current) return;
          setResult(next);
        } catch {
          if (gen !== genRef.current) return;
          setResult(null);
        } finally {
          if (gen === genRef.current) setComputing(false);
        }
      });
    }, debounceMs);

    return () => {
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- caller supplies explicit deps list
  }, [enabled, debounceMs, clearOnDisable, keepStaleWhileRevalidate, ...deps]);

  return { result, computing };
}

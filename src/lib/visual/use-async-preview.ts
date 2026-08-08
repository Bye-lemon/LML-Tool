import { useEffect, useRef, useState } from "react";
import { runAfterPaint } from "./yield-main";

export interface AsyncPreviewState<T> {
  result: T | null;
  loading: boolean;
}

/**
 * Debounced async preview computation that yields to paint first.
 * Keeps previous result while recomputing so the canvas doesn't flash empty.
 */
export function useAsyncPreview<T>(
  compute: () => T | null,
  deps: unknown[],
  options?: { delayMs?: number; enabled?: boolean },
): AsyncPreviewState<T> {
  const delayMs = options?.delayMs ?? 80;
  const enabled = options?.enabled ?? true;
  const [result, setResult] = useState<T | null>(null);
  const [loading, setLoading] = useState(false);
  const genRef = useRef(0);
  const computeRef = useRef(compute);
  computeRef.current = compute;

  useEffect(() => {
    if (!enabled) {
      setResult(null);
      setLoading(false);
      return;
    }
    const gen = ++genRef.current;
    setLoading(true);
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const next = await runAfterPaint(() => computeRef.current());
          if (genRef.current !== gen) return;
          setResult(next);
        } catch {
          if (genRef.current !== gen) return;
          setResult(null);
        } finally {
          if (genRef.current === gen) setLoading(false);
        }
      })();
    }, delayMs);
    return () => {
      window.clearTimeout(timer);
      // Invalidate in-flight work when deps change.
      genRef.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deps provided by caller
  }, [enabled, delayMs, ...deps]);

  return { result, loading };
}

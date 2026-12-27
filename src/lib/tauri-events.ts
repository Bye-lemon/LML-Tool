import { listen, type EventCallback, type UnlistenFn } from "@tauri-apps/api/event";

/**
 * Safely subscribe to an async Tauri unlisten-returning listener (e.g. `listen()` or `win.onResized()`).
 * Handles StrictMode double-unmount races and swallows late rejections during teardown.
 */
export function bindAsyncUnlisten(promise: Promise<UnlistenFn>, onError?: (error: unknown) => void): () => void {
  let disposed = false;
  let unlisten: UnlistenFn | undefined;
  void promise
    .then((stop) => {
      if (disposed) {
        stop();
      } else {
        unlisten = stop;
      }
    })
    .catch((error) => {
      if (!disposed) onError?.(error);
    });
  return () => {
    disposed = true;
    unlisten?.();
  };
}

/**
 * Subscribe to a Tauri event with unmount-race protection and safe error handling.
 */
export function listenSafe<T>(
  event: string,
  handler: EventCallback<T>,
  options?: { onReady?: () => void | Promise<unknown>; onError?: (error: unknown) => void },
): () => void {
  let disposed = false;
  let unlisten: UnlistenFn | undefined;
  void listen<T>(event, (evt) => {
    if (!disposed) handler(evt);
  })
    .then((stop) => {
      if (disposed) {
        stop();
        return;
      }
      unlisten = stop;
      return options?.onReady?.();
    })
    .catch((error) => {
      if (!disposed) options?.onError?.(error);
    });
  return () => {
    disposed = true;
    unlisten?.();
  };
}

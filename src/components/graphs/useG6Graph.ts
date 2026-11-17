import { useCallback, useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import type { Graph, GraphOptions, IPointerEvent } from "@antv/g6";

interface Options {
  host: RefObject<HTMLDivElement | null>;
  options: () => GraphOptions;
  revision: unknown;
  synchronize: (graph: Graph, element: HTMLDivElement) => Promise<void>;
  onSelect?: (id: string) => void;
  onExpand?: (id: string) => void;
  onInteract?: () => void;
}

/** One serialized G6 lifecycle for all relationship graphs. Domain data stays with the caller. */
export function useG6Graph(options: Options) {
  const current = useRef<Graph | null>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const configure = useEffectEvent(() => options.options());
  const synchronize = useEffectEvent(async (graph: Graph, element: HTMLDivElement) => {
    await options.synchronize(graph, element);
    if (current.current === graph) setError(null);
  });
  const select = useEffectEvent((event: IPointerEvent) => {
    if ("id" in event.target) options.onSelect?.(event.target.id);
  });
  const expand = useEffectEvent((event: IPointerEvent) => {
    if ("id" in event.target) options.onExpand?.(event.target.id);
  });
  const interact = useEffectEvent(() => options.onInteract?.());

  const run = useCallback((action: (graph: Graph) => void | Promise<void>) => {
    const graph = current.current;
    if (!graph) return;
    queue.current = queue.current
      .then(async () => {
        if (current.current !== graph) return;
        await action(graph);
      })
      .catch((reason: unknown) => {
        if (current.current === graph) setError(String(reason));
      });
  }, []);

  useEffect(() => {
    const element = options.host.current;
    if (!element) return;
    let disposed = false;
    let owned: Graph | null = null;
    void import("@antv/g6")
      .then(({ Graph }) => {
        if (disposed) return;
        owned = new Graph({
          ...configure(),
          container: element,
          width: element.clientWidth,
          height: element.clientHeight,
        });
        current.current = owned;
        owned.on("node:click", select);
        owned.on("node:dblclick", expand);
        owned.on("canvas:dragstart", interact);
        owned.on("node:dragstart", interact);
        owned.on("combo:dragstart", interact);
        setReady(true);
      })
      .catch((reason: unknown) => {
        if (!disposed) setError(String(reason));
      });
    const resize = new ResizeObserver(() => {
      if (element.clientWidth && element.clientHeight) owned?.setSize(element.clientWidth, element.clientHeight);
    });
    resize.observe(element);
    const theme = new MutationObserver(() => run((graph) => synchronize(graph, element)));
    // Never observe G6's own container styles: a draw can update them.
    for (let node = element.parentElement; node; node = node.parentElement)
      theme.observe(node, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
    element.addEventListener("wheel", interact, { passive: true });
    return () => {
      disposed = true;
      resize.disconnect();
      theme.disconnect();
      element.removeEventListener("wheel", interact);
      if (current.current === owned) current.current = null;
      void queue.current.then(() => owned?.destroy());
    };
  }, [options.host, run]);

  useEffect(() => {
    const element = options.host.current;
    if (!ready || !element) return;
    let stale = false;
    run(async (graph) => {
      if (!stale) await synchronize(graph, element);
    });
    return () => {
      stale = true;
    };
  }, [ready, options.host, options.revision, run]);

  return { ready, error, run };
}

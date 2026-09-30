import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

export interface NlpResourceRegistration {
  source: string;
  getText: () => string;
  kind?: "text" | "json";
  description?: string;
  filename?: string;
  enabled?: boolean;
}
export interface NlpResource {
  id: string;
  ownerPath: string;
  scopeId: string;
  source: string;
  kind: "text" | "json";
  description?: string;
  filename?: string;
  getText: () => string;
}
type ResourceSnapshot = {
  revision: number;
  ownerPath: string;
  resources: NlpResource[];
  selection: NlpResource | null;
  selectionNotice: string;
};
const resources = new Map<string, NlpResource>();
const listeners = new Set<() => void>();
let activePath = "";
let activeScopeId = "";
let selection: NlpResource | null = null;
let selectionNotice = "";
let snapshot: ResourceSnapshot = { revision: 0, ownerPath: "", resources: [], selection: null, selectionNotice: "" };
const ScopeContext = createContext<{ path: string; id: string } | null>(null);
const normalizePath = (path: string) => {
  const value = path.replace(/^#/, "").split("?")[0].replace(/\/$/, "");
  return value === "/nlp" || value.startsWith("/nlp/") ? value : "";
};
function publish() {
  snapshot = {
    revision: snapshot.revision + 1,
    ownerPath: activePath,
    resources: [...resources.values()].filter(
      (resource) => resource.ownerPath === activePath && resource.scopeId === activeScopeId,
    ),
    selection: selection?.ownerPath === activePath && selection.scopeId === activeScopeId ? selection : null,
    selectionNotice,
  };
  listeners.forEach((listener) => listener());
}
export function setNlpResourcePage(path: string, scopeId = "") {
  const next = normalizePath(path);
  if (activePath === next && activeScopeId === scopeId) return;
  activePath = next;
  activeScopeId = scopeId;
  selection = null;
  selectionNotice = "";
  publish();
}
export function getNlpResourceSnapshot() {
  return snapshot;
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useNlpResources() {
  return useSyncExternalStore(subscribe, getNlpResourceSnapshot, getNlpResourceSnapshot);
}

export function NlpResourceScope({ path, children }: { path: string; children: ReactNode }) {
  const ownerPath = normalizePath(path);
  const id = useId();
  const scopeId = `${id}:${ownerPath}`;
  useEffect(() => {
    setNlpResourcePage(ownerPath, scopeId);
    return () => {
      if (activeScopeId === scopeId) setNlpResourcePage("");
    };
  }, [ownerPath, scopeId]);
  return createElement(
    ScopeContext.Provider,
    { value: { path: ownerPath, id: scopeId } },
    createElement(
      "div",
      { "data-nlp-resource-page": ownerPath, "data-nlp-resource-scope": scopeId, className: "min-w-0" },
      children,
    ),
  );
}

/** Register a current-page resource by reference. Text is materialized only when the sharing panel needs it. */
export function useNlpResource({
  source,
  getText,
  kind = "text",
  description,
  filename,
  enabled = true,
}: NlpResourceRegistration) {
  const scope = useContext(ScopeContext);
  const [fallbackOwner] = useState(() => ({
    path: normalizePath(typeof window === "undefined" ? "" : window.location.hash) || activePath,
    id: activeScopeId,
  }));
  const ownerPath = (scope ?? fallbackOwner).path;
  const scopeId = (scope ?? fallbackOwner).id;
  const id = useId();
  const read = useRef(getText);
  useLayoutEffect(() => {
    read.current = getText;
  }, [getText]);
  useEffect(() => {
    if (!enabled || !ownerPath) return;
    const resource: NlpResource = {
      id,
      ownerPath,
      scopeId,
      source,
      kind,
      description,
      filename,
      getText: () => read.current(),
    };
    resources.set(id, resource);
    publish();
    return () => {
      if (resources.get(id) === resource) {
        resources.delete(id);
        publish();
      }
    };
  }, [id, ownerPath, scopeId, source, kind, description, filename, enabled]);
  useEffect(() => {
    if (enabled && resources.has(id)) publish();
  }, [getText, id, enabled]);
}

function visibleInPage(element: Element | null, ownerPath: string): element is HTMLElement {
  if (!(element instanceof HTMLElement) || !element.isConnected) return false;
  if (element.closest("[hidden], [inert], [aria-hidden='true'], script, style, template")) return false;
  if (element.closest("[data-nlp-resource-page]")?.getAttribute("data-nlp-resource-page") !== ownerPath) return false;
  if (element.closest("[data-nlp-resource-scope]")?.getAttribute("data-nlp-resource-scope") !== activeScopeId)
    return false;
  if (!element.getClientRects().length) return false;
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const style = window.getComputedStyle(node);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.visibility === "collapse" ||
      style.opacity === "0"
    )
      return false;
  }
  return true;
}

/** Call synchronously before the host dialog takes focus. Never reads passwords, hidden controls or hidden DOM text. */
export function captureNlpSelection() {
  selection = null;
  selectionNotice = "";
  const ownerPath = normalizePath(typeof window === "undefined" ? "" : window.location.hash) || activePath;
  if (!ownerPath || typeof document === "undefined") {
    publish();
    return;
  }
  let text = "";
  const focus = document.activeElement;
  if ((focus instanceof HTMLTextAreaElement || focus instanceof HTMLInputElement) && visibleInPage(focus, ownerPath)) {
    const eligible =
      focus instanceof HTMLTextAreaElement || ["text", "search", "url", "tel", "email"].includes(focus.type);
    if (
      eligible &&
      focus.selectionStart !== null &&
      focus.selectionEnd !== null &&
      focus.selectionEnd > focus.selectionStart
    ) {
      if (focus.selectionEnd - focus.selectionStart > 1048576)
        selectionNotice = "选区超过 1 Mi 个 UTF-16 单元，请缩小选区或选择页面资源。";
      else text = focus.value.slice(focus.selectionStart, focus.selectionEnd);
    }
  } else {
    const selected = window.getSelection();
    if (selected?.rangeCount && !selected.isCollapsed) {
      const range = selected.getRangeAt(0);
      const root = range.commonAncestorContainer;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node: Node | null = root.nodeType === Node.TEXT_NODE ? root : walker.nextNode();
      const parts: string[] = [];
      let count = 0,
        units = 0;
      while (node) {
        if (++count > 20000) {
          selectionNotice = "选区节点过多，请缩小选区。";
          break;
        }
        if (range.intersectsNode(node) && visibleInPage(node.parentElement, ownerPath)) {
          const start = node === range.startContainer ? range.startOffset : 0;
          const end = node === range.endContainer ? range.endOffset : (node.nodeValue?.length ?? 0);
          const part = (node.nodeValue ?? "").slice(start, end);
          units += part.length;
          if (units > 1048576) {
            selectionNotice = "选区超过 1 Mi 个 UTF-16 单元，请缩小选区。";
            break;
          }
          parts.push(part);
        }
        node = walker.nextNode();
      }
      if (!selectionNotice) text = parts.join("");
    }
  }
  if (text)
    selection = {
      id: "nlp-current-selection",
      ownerPath,
      scopeId: activeScopeId,
      source: "当前页面选区",
      kind: "text",
      description: "打开共享窗口前选中的可见文本",
      filename: "nlp-selection.txt",
      getText: () => text,
    };
  publish();
}
export function clearNlpSelection() {
  if (selection || selectionNotice) {
    selection = null;
    selectionNotice = "";
    publish();
  }
}

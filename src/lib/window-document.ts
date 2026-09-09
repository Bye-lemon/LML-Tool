import { useEffect } from "react";

export const WINDOW_DOCUMENT_EVENT = "lml-window-document";
export function useWindowDocument(name: string) {
  useEffect(() => {
    const owner = Symbol();
    window.dispatchEvent(new CustomEvent(WINDOW_DOCUMENT_EVENT, { detail: { owner, name } }));
    return () => {
      window.dispatchEvent(new CustomEvent(WINDOW_DOCUMENT_EVENT, { detail: { owner, name: "", clear: true } }));
    };
  }, [name]);
}

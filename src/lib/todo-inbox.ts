import { useSyncExternalStore } from "react";

export interface InboxItem {
  id: string;
  title: string;
  detail: string;
  route?: string;
  /** known_hosts 里仍然留着这个 IP 的旧条目，可一键清理。 */
  cleanIp?: string;
  createdAt: number;
}

const STORAGE_KEY = "lml-tool-todo-inbox";
const MAX_ITEMS = 50;

let items: InboxItem[] = [];
let loaded = false;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function read(): InboxItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is InboxItem => {
      if (!item || typeof item !== "object") return false;
      const value = item as Partial<InboxItem>;
      return typeof value.id === "string" && typeof value.title === "string";
    });
  } catch {
    return [];
  }
}

function persist(next: InboxItem[]) {
  items = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 存不下就只保留内存状态，不阻断操作。
  }
  emit();
}

function ensureLoaded() {
  if (loaded) return;
  loaded = true;
  items = read();
}

export function subscribeInbox(listener: () => void): () => void {
  ensureLoaded();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getInboxItems(): InboxItem[] {
  ensureLoaded();
  return items;
}

export function useInboxItems(): InboxItem[] {
  return useSyncExternalStore(subscribeInbox, getInboxItems, getInboxItems);
}

export function addInboxItem(input: Omit<InboxItem, "createdAt"> & { createdAt?: number }) {
  ensureLoaded();
  if (items.some((item) => item.id === input.id)) return;
  const next = [{ ...input, createdAt: input.createdAt ?? Date.now() }, ...items].slice(0, MAX_ITEMS);
  persist(next);
}

export function dismissInboxItem(id: string) {
  ensureLoaded();
  persist(items.filter((item) => item.id !== id));
}

export function clearInbox() {
  persist([]);
}

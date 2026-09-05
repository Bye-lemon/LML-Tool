import { useSyncExternalStore } from "react";

export const NLP_TOOLS = [
  { path: "/nlp", label: "分词实验室" },
  { path: "/nlp/diff", label: "文本对比实验室" },
  { path: "/nlp/regex", label: "模式匹配实验室" },
  { path: "/nlp/unicode", label: "Unicode 检查" },
] as const;

const SAMPLE = "你好，世界！Hello, world! 👋\nTokenization turns text into tokens.";
export type NlpTargetSlot = "primary" | "secondary";
type Transfer = {
  id: number;
  source: string;
  target: string;
  targetSlot: NlpTargetSlot;
  text: string;
  beforeText: string;
  time: string;
};
type Draft = { primary: string; secondary: string };
type Workspace = { text: string; drafts: Record<string, Draft>; history: Transfer[]; revision: number };
let state: Workspace = { text: SAMPLE, drafts: {}, history: [], revision: 0 };
const listeners = new Set<() => void>();
function publish(next: Workspace) {
  state = next;
  listeners.forEach((fn) => fn());
}
export function setNlpText(text: string) {
  publish({ ...state, text, drafts: {}, revision: state.revision + 1 });
}
function draftFor(scope: string): Draft {
  return state.drafts[scope] ?? { primary: state.text, secondary: "" };
}
function setDraftText(scope: string, slot: NlpTargetSlot, text: string) {
  publish({
    ...state,
    drafts: { ...state.drafts, [scope]: { ...draftFor(scope), [slot]: text } },
    revision: state.revision + 1,
  });
}
export function transferNlpText(text: string, source: string, target: string, targetSlot: NlpTargetSlot = "primary") {
  const id = state.revision + 1;
  const draft = draftFor(target);
  publish({
    ...state,
    drafts: { ...state.drafts, [target]: { ...draft, [targetSlot]: text } },
    revision: id,
    history: [
      { id, source, target, targetSlot, text, beforeText: draft[targetSlot], time: new Date().toLocaleTimeString() },
      ...state.history,
    ].slice(0, 8),
  });
}
export function restoreNlpTransfer(id: number) {
  const entry = state.history.find((item) => item.id === id);
  if (entry) setDraftText(entry.target, entry.targetSlot, entry.text);
}
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
const snapshot = () => state;
export function useNlpWorkspace(scope?: string) {
  const workspace = useSyncExternalStore(subscribe, snapshot, snapshot);
  const draft = scope
    ? (workspace.drafts[scope] ?? { primary: workspace.text, secondary: "" })
    : { primary: workspace.text, secondary: "" };
  return {
    ...workspace,
    text: draft.primary,
    secondaryText: draft.secondary,
    setText: (text: string) => (scope ? setDraftText(scope, "primary", text) : setNlpText(text)),
    setSecondaryText: (text: string) => setDraftText(scope ?? "/nlp/diff", "secondary", text),
  };
}

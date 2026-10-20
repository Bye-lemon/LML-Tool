import { createStore, useSelector } from "@tanstack/react-store";
import { stageRecoveryDrafts, type SavedDrafts } from "@/lib/workspace-recovery";

export const NLP_TOOLS = [
  { path: "/nlp", label: "分词实验室" },
  { path: "/nlp/diff", label: "文本对比实验室" },
  { path: "/nlp/embedding", label: "Embedding 实验室" },
  { path: "/nlp/regex", label: "正则实验室" },
  { path: "/nlp/unicode", label: "Unicode 检查" },
] as const;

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
const workspaceStore = createStore<Workspace>({ text: "", drafts: {}, history: [], revision: 0 });
let sharedTextEdited = false;
function publish(next: Workspace) {
  workspaceStore.setState(() => next);
  stageRecoveryDrafts({ text: next.text, drafts: next.drafts });
}
export function restoreNlpDrafts(saved: SavedDrafts) {
  const state = workspaceStore.get();
  // A scope edited in this run always wins over the previous session.
  const untouched = Object.fromEntries(
    Object.entries(saved.drafts).filter(([scope]) => !sharedTextEdited && !Object.hasOwn(state.drafts, scope)),
  );
  publish({
    ...state,
    text: sharedTextEdited ? state.text : saved.text,
    drafts: { ...untouched, ...state.drafts },
    revision: state.revision + 1,
  });
}
export function setNlpText(text: string) {
  const state = workspaceStore.get();
  sharedTextEdited = true;
  publish({ ...state, text, drafts: {}, revision: state.revision + 1 });
}
function draftFor(scope: string): Draft {
  const state = workspaceStore.get();
  return state.drafts[scope] ?? { primary: state.text, secondary: "" };
}
function setDraftText(scope: string, slot: NlpTargetSlot, text: string) {
  const state = workspaceStore.get();
  publish({
    ...state,
    drafts: { ...state.drafts, [scope]: { ...draftFor(scope), [slot]: text } },
    revision: state.revision + 1,
  });
}
export function transferNlpText(text: string, source: string, target: string, targetSlot: NlpTargetSlot = "primary") {
  const state = workspaceStore.get();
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
  const state = workspaceStore.get();
  const entry = state.history.find((item) => item.id === id);
  if (entry) setDraftText(entry.target, entry.targetSlot, entry.text);
}
export function useNlpWorkspace(scope?: string) {
  const workspace = useSelector(workspaceStore, (state) => state);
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

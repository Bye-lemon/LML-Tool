import { applicationFilter } from "./applications";

const APPLICATION_KEY = "lml:agent-trace:application";
const LIBRARY_KEY = "lml:codex-trace:library-open";

export function loadApplicationFilter() {
  try {
    return applicationFilter(localStorage.getItem(APPLICATION_KEY));
  } catch {
    return "all";
  }
}
export function saveApplicationFilter(value: string) {
  try {
    localStorage.setItem(APPLICATION_KEY, applicationFilter(value));
  } catch {
    /* Filtering remains available without persistence. */
  }
}
export function loadTraceLibraryOpen() {
  try {
    return localStorage.getItem(LIBRARY_KEY) !== "false";
  } catch {
    return true;
  }
}
export function saveTraceLibraryOpen(open: boolean) {
  try {
    localStorage.setItem(LIBRARY_KEY, String(open));
  } catch {
    /* The control remains usable without persistence. */
  }
}

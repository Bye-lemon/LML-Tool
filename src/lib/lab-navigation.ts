import { cn } from "@/lib/utils";

/** Shared selection treatment for routed visual labs and local NLP modes. */
export function labTabClass(active: boolean) {
  return cn(
    "focus-windows cursor-pointer rounded-md px-3.5 py-1.5 text-sm font-medium whitespace-nowrap transition-colors",
    active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
  );
}

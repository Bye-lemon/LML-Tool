import { useCallback } from "react";
import { useNlpResource } from "@/lib/nlp-resources";

/** Compatibility adapter: result producers register resources without adding page controls. */
export function TextTransfer({ text, source }: { text: string; source: string }) {
  const getText = useCallback(() => text, [text]);
  useNlpResource({ source, getText });
  return null;
}

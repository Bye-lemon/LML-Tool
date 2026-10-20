import type { ComponentProps } from "react";
import { highlightCode } from "@/lib/code-highlight";
import "./code-highlight.css";

/** Static code only. Unknown languages remain escaped plain text. */
export function HighlightedCode({
  text,
  language = "plaintext",
  ...props
}: ComponentProps<"code"> & { text: string; language?: string }) {
  return <code {...props} dangerouslySetInnerHTML={{ __html: highlightCode(text, language) }} />;
}

export function CodePreview({
  text,
  language = "json",
  ...props
}: ComponentProps<"pre"> & { text: string; language?: string }) {
  return (
    <pre {...props} className={`code-highlight ${props.className ?? ""}`}>
      <HighlightedCode text={text} language={language} />
    </pre>
  );
}

import { type ReactNode } from "react";
import { Markdown } from "@tanstack/markdown/react";
import { streamingMarkdownExtension } from "@tanstack/markdown/extensions/streaming";
import { codeParts, ExternalLink, Header } from "./shared";
const extensions = [streamingMarkdownExtension()];
function Pre({ children }: { children?: ReactNode }) {
  const { code, language } = codeParts(children);
  return (
    <>
      <Header code={code.endsWith("\n") ? code : `${code}\n`} language={language} />
      <pre>{children}</pre>
    </>
  );
}
const components = { pre: Pre, a: ExternalLink };
export function Renderer({ source }: { source: string }) {
  return (
    <div className="mmx-markdown eval-markdown">
      <Markdown frontmatter={false} headingIds={false} extensions={extensions} components={components}>
        {source}
      </Markdown>
    </div>
  );
}

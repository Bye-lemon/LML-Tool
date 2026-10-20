// Matches ChatMessage's production react-markdown + remark-gfm options and code/link wrappers.
import { type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { codeParts, ExternalLink, Header } from "./shared";
function Pre({ children }: { children?: ReactNode }) {
  const { code, language } = codeParts(children);
  return (
    <>
      <Header code={code} language={language} />
      <pre>{children}</pre>
    </>
  );
}
const components = { pre: Pre, a: ExternalLink };
export function Renderer({ source }: { source: string }) {
  return (
    <div className="mmx-markdown eval-markdown">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {source}
      </ReactMarkdown>
    </div>
  );
}

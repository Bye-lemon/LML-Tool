import { Children, isValidElement, useState, type ReactNode } from "react";
import { Copy } from "lucide-react";
import { Button } from "@/components/ui/button";

export function codeParts(children: ReactNode) {
  const child = Children.toArray(children)[0];
  const props = isValidElement<{ className?: string; children?: ReactNode }>(child) ? child.props : undefined;
  const code = Children.toArray(props?.children)
    .map((value) => (typeof value === "string" || typeof value === "number" ? String(value) : ""))
    .join("");
  return { code, language: props?.className?.replace(/^language-/, "") ?? "" };
}
export function Header({ code, language }: { code: string; language: string }) {
  const [notice, setNotice] = useState("");
  return (
    <div className="mmx-code-header flex items-center justify-between gap-2 px-3 py-1">
      <span>{language || "代码"}</span>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="ml-auto size-8"
        tooltip="复制代码"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(code);
            setNotice("已复制");
          } catch {
            setNotice("复制失败");
          }
        }}
      >
        <Copy aria-hidden="true" />
      </Button>
      <span role="status" className="sr-only">
        {notice}
      </span>
    </div>
  );
}
export function ExternalLink({ href, children }: { href?: string; children?: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

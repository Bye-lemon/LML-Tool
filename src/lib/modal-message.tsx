import { MonospacePath } from "@/components/toolchain/display";
import { ToolchainPathBox } from "@/components/toolchain/ToolchainTable";
import { cn } from "@/lib/utils";
/** Windows 绝对路径（含 site-packages 等长路径） */
const WINDOWS_PATH_RE = /([A-Za-z]:[\\/](?:[^\s,，。:\n]|\\)+)/g;

export type MessagePart = { type: "text"; value: string } | { type: "path"; value: string };

export function splitMessagePaths(message: string): MessagePart[] {
  const parts: MessagePart[] = [];
  let lastIndex = 0;

  for (const match of message.matchAll(WINDOWS_PATH_RE)) {
    const index = match.index ?? 0;
    if (index > lastIndex) {
      parts.push({ type: "text", value: message.slice(lastIndex, index) });
    }
    parts.push({ type: "path", value: match[1] });
    lastIndex = index + match[1].length;
  }

  if (lastIndex < message.length) {
    parts.push({ type: "text", value: message.slice(lastIndex) });
  }

  return parts.length > 0 ? parts : [{ type: "text", value: message }];
}

export function messageContainsPath(message: string): boolean {
  WINDOWS_PATH_RE.lastIndex = 0;
  return WINDOWS_PATH_RE.test(message);
}

function MessageParagraph({ text, className }: { text: string; className?: string }) {
  const parts = splitMessagePaths(text);
  const hasPath = parts.some((part) => part.type === "path");

  if (!hasPath) {
    return <p className={cn("text-muted-foreground whitespace-pre-wrap", className)}>{text}</p>;
  }

  return (
    <div className={cn("text-muted-foreground space-y-2 text-sm leading-relaxed", className)}>
      {parts.map((part, index) =>
        part.type === "text" ? (
          part.value.trim() ? (
            <span key={index} className="whitespace-pre-wrap">
              {part.value}
            </span>
          ) : null
        ) : (
          <ToolchainPathBox key={index} className="overflow-hidden">
            <MonospacePath value={part.value} mode="break" />
          </ToolchainPathBox>
        ),
      )}
    </div>
  );
}

/** 弹窗 / 告警正文：自动识别 Windows 路径并单独展示。 */
export function ModalMessageBody({
  message,
  className,
}: {
  message: string;
  className?: string;
}) {
  const paragraphs = message.split(/\n+/).filter((line) => line.trim().length > 0);

  return (
    <div className={cn("space-y-3 text-left", className)}>
      {paragraphs.map((paragraph, index) => (
        <MessageParagraph key={`${index}-${paragraph.slice(0, 24)}`} text={paragraph} />
      ))}
    </div>
  );
}

/** 单行警告 / 列表项：含路径时拆开展示。 */
export function PathAwareText({ children, className }: { children: string; className?: string }) {
  if (!messageContainsPath(children)) {
    return <span className={cn("break-words", className)}>{children}</span>;
  }

  const parts = splitMessagePaths(children);
  return (
    <div className={cn("space-y-2", className)}>
      {parts.map((part, index) =>
        part.type === "text" ? (
          part.value.trim() ? (
            <span key={index} className="break-words whitespace-pre-wrap">
              {part.value}
            </span>
          ) : null
        ) : (
          <ToolchainPathBox key={index} className="overflow-hidden">
            <MonospacePath value={part.value} mode="truncate" />
          </ToolchainPathBox>
        ),
      )}
    </div>
  );
}

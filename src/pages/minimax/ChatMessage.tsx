import { Children, isValidElement, useState, type ReactNode } from "react";
import { Markdown } from "@tanstack/markdown/react";
import { streamingMarkdownExtension } from "@tanstack/markdown/extensions/streaming";
import { CodePreview, HighlightedCode } from "@/components/ui/code-highlight";
import { Brain, ChevronLeft, ChevronRight, Copy, Pencil, RotateCcw, Search, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Message, MessageContent, MessageFooter, MessageHeader } from "@/components/ui/message";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";
import type { ChatMessage, ChatTool } from "@/lib/minimax-chat";
import { ChatSpeechAction } from "./ChatVoice";

function CopyButton({ text, label = "复制" }: { text: string; label?: string }) {
  const [notice, setNotice] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice("已复制");
    } catch {
      setNotice("复制失败");
    }
  };
  return (
    <span className="inline-flex shrink-0 items-center">
      <Button
        type="button"
        size="icon"
        className="size-8"
        tooltip={label}
        variant="ghost"
        disabled={!text}
        onClick={() => void copy()}
      >
        <Copy className="size-3" aria-hidden="true" />
      </Button>
      <span role="status" className="sr-only">
        {notice}
      </span>
    </span>
  );
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const child = Children.toArray(children)[0];
  const props = isValidElement<{ className?: string; children?: ReactNode }>(child) ? child.props : undefined;
  const code = Children.toArray(props?.children)
    .map((value) => (typeof value === "string" || typeof value === "number" ? String(value) : ""))
    .join("");
  const language = props?.className?.replace(/^language-/, "");
  return (
    <>
      <div className="mmx-code-header flex flex-wrap items-center justify-between gap-2 px-3 py-1">
        <span className="text-muted-foreground text-xs">{language || "代码"}</span>
        <div className="ml-auto">
          <CopyButton text={code && !code.endsWith("\n") ? `${code}\n` : code} label="复制代码" />
        </div>
      </div>
      <pre className="code-highlight">
        <HighlightedCode text={code} language={language} />
      </pre>
    </>
  );
}

const markdownExtensions = [streamingMarkdownExtension()];
function focusEditor(input: HTMLTextAreaElement | null) {
  input?.focus();
}
const markdownComponents = {
  pre: CodeBlock,
  a: ({ children, href }: { children?: ReactNode; href?: string }) => (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  ),
};

function ToolTrace({ tool, interrupted }: { tool: ChatTool; interrupted: boolean }) {
  const unfinished = tool.status === "running" || tool.status === "pending";
  const status = interrupted && unfinished ? "error" : tool.status === "complete" ? undefined : tool.status;
  const label =
    interrupted && unfinished
      ? "已中断"
      : ({ pending: "等待调用", running: "正在调用", complete: "完成", error: "失败" } as const)[tool.status];
  const name =
    tool.name === "web_search" ? "联网搜索" : tool.name === "subscription_status" ? "查询订阅状态" : tool.name;
  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger>
        <TraceLine status={status}>
          <TraceIcon>{tool.name === "web_search" ? <Search /> : <Wrench />}</TraceIcon>
          <TraceTitle>
            {name} · {label}
          </TraceTitle>
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent>
        <p className="text-xs font-medium">调用参数</p>
        <CodePreview
          className="mt-1 max-h-48 overflow-auto text-sm [overflow-wrap:anywhere] whitespace-pre-wrap"
          text={JSON.stringify(tool.args, null, 2)}
        />
        {tool.result !== undefined && (
          <>
            <p className="mt-3 text-xs font-medium">调用结果</p>
            <pre className="mt-1 max-h-60 overflow-auto text-sm [overflow-wrap:anywhere] whitespace-pre-wrap">
              {tool.result}
            </pre>
          </>
        )}
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

export function ChatMessageView({
  message,
  onReload,
  onEdit,
  editor,
  version,
}: {
  message: ChatMessage;
  onReload?: () => void;
  onEdit?: () => void;
  version?: { current: number; total: number; disabled: boolean; onSwitch: (index: number) => void };
  editor?: {
    text: string;
    error: string;
    onChange: (text: string) => void;
    onCancel: () => void;
    onSubmit: () => void;
  };
}) {
  const user = message.role === "user";
  const running = message.status === "running";
  return (
    <Message
      align={user ? "end" : "start"}
      className={editor ? "w-full" : user ? "ml-auto w-fit max-w-[90%]" : "animate-fade-in"}
    >
      <MessageContent className={user ? "gap-1" : "space-y-1"}>
        {!user && <MessageHeader className="px-0">MiniMax</MessageHeader>}
        {!user && (message.reasoning || message.tools?.length) ? (
          <Trace>
            {message.reasoning && (
              <TraceCollapsible>
                <TraceCollapsibleTrigger>
                  <TraceLine>
                    <TraceIcon>
                      <Brain />
                    </TraceIcon>
                    <TraceTitle>思考过程</TraceTitle>
                  </TraceLine>
                </TraceCollapsibleTrigger>
                <TraceCollapsibleContent>
                  <p className="text-sm [overflow-wrap:anywhere] whitespace-pre-wrap">{message.reasoning}</p>
                </TraceCollapsibleContent>
              </TraceCollapsible>
            )}
            {message.tools?.map((tool) => (
              <ToolTrace key={tool.id} tool={tool} interrupted={!running && message.status !== "complete"} />
            ))}
          </Trace>
        ) : null}
        {editor ? (
          <form
            className="bg-muted w-full space-y-3 rounded-xl p-3"
            aria-label="编辑消息"
            onSubmit={(event) => {
              event.preventDefault();
              editor.onSubmit();
            }}
          >
            <Textarea
              ref={focusEditor}
              aria-label="编辑消息内容"
              maxLength={100000}
              rows={4}
              value={editor.text}
              onChange={(event) => editor.onChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape" && !event.nativeEvent.isComposing) editor.onCancel();
              }}
            />
            <p className="text-muted-foreground text-xs">发送后会生成新版本，原消息及后续对话可通过版本切换恢复。</p>
            {editor.error && (
              <p role="alert" className="text-destructive text-sm">
                {editor.error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={editor.onCancel}>
                取消编辑
              </Button>
              <Button type="submit" disabled={!editor.text.trim()}>
                保存并重新生成
              </Button>
            </div>
          </form>
        ) : user ? (
          <p className="bg-muted rounded-xl px-3 py-2 [overflow-wrap:anywhere] whitespace-pre-wrap">{message.text}</p>
        ) : (
          <div className="mmx-markdown">
            <Markdown
              frontmatter={false}
              headingIds={false}
              extensions={markdownExtensions}
              components={markdownComponents}
            >
              {message.text}
            </Markdown>
          </div>
        )}
        {!user && running && (
          <p role="status" className="text-muted-foreground text-sm">
            正在生成…
          </p>
        )}
        {!user && message.error && (
          <p
            role={message.status === "error" ? "alert" : "status"}
            className={message.status === "error" ? "text-destructive text-sm" : "text-muted-foreground text-sm"}
          >
            {message.error}
          </p>
        )}
        {!running && !editor && (
          <MessageFooter className="flex-wrap gap-0.5 px-0">
            {version && (
              <div
                role="group"
                aria-label={user ? "消息版本" : "回复版本"}
                className="mr-1 inline-flex items-center gap-1"
              >
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  tooltip={user ? "上一个消息版本" : "上一个回复版本"}
                  disabled={version.disabled || version.current === 0}
                  onClick={() => version.onSwitch(version.current - 1)}
                >
                  <ChevronLeft className="size-3" aria-hidden="true" />
                </Button>
                <span
                  role="status"
                  aria-label={`第 ${version.current + 1} 个版本，共 ${version.total} 个`}
                  className="text-muted-foreground text-xs tabular-nums"
                >
                  {version.current + 1} / {version.total}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  tooltip={user ? "下一个消息版本" : "下一个回复版本"}
                  disabled={version.disabled || version.current === version.total - 1}
                  onClick={() => version.onSwitch(version.current + 1)}
                >
                  <ChevronRight className="size-3" aria-hidden="true" />
                </Button>
              </div>
            )}
            {!user && <ChatSpeechAction id={message.id} text={message.text} />}
            <CopyButton text={message.text} />
            {onEdit && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8"
                tooltip="编辑并重新生成"
                onClick={onEdit}
              >
                <Pencil className="size-3" aria-hidden="true" />
              </Button>
            )}
            {onReload && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8"
                tooltip="重新生成"
                onClick={onReload}
              >
                <RotateCcw className="size-3" aria-hidden="true" />
              </Button>
            )}
          </MessageFooter>
        )}
      </MessageContent>
    </Message>
  );
}

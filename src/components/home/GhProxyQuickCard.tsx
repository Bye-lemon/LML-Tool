import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ArrowRight, ArrowUpRight, Check, ClipboardPaste, Copy, ExternalLink, X } from "@/components/ui/fluent-icons";
import { Input } from "@/components/ui/input";
import { HelpTooltip } from "@/components/ui/tooltip";
import { copyTextToClipboard, notifyOperationError, readTextFromClipboard } from "@/lib/feedback";
import { openAcceleratedUrl } from "@/lib/gh-proxy-api";
import {
  convertUniversalProxy,
  DEFAULT_PROXY_FORMATS,
  detectProxySource,
  PROXY_SOURCE_LABELS,
  type ProxyFormatBySource,
  type ProxySourceSelection,
} from "@/lib/proxy-converter";
import { ROUTES } from "@/lib/routes";

interface QuickSubmitted {
  input: string;
  sourceSelection: ProxySourceSelection;
  formats: ProxyFormatBySource;
}

function buildConverterPath(query: string, source?: ProxySourceSelection): string {
  const params = new URLSearchParams();
  if (query.trim()) params.set("q", query.trim());
  if (source && source !== "auto") params.set("source", source);
  const qs = params.toString();
  return qs ? `${ROUTES.proxyConvert}?${qs}` : ROUTES.proxyConvert;
}

export function GhProxyQuickCard() {
  const navigate = useNavigate();
  const [input, setInput] = useState("");
  const [submitted, setSubmitted] = useState<QuickSubmitted | null>(null);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const liveDetection = detectProxySource(input, "auto");
  const conversion = submitted
    ? convertUniversalProxy(submitted.input, submitted.sourceSelection, submitted.formats)
    : null;
  const recommended =
    conversion?.kind === "links"
      ? (conversion.links.find((item) => item.node.recommended) ?? conversion.links[0])
      : null;

  const runConvert = (nextInput: string, nextSelection: ProxySourceSelection = "auto") => {
    const trimmed = nextInput.trim();
    const detection = detectProxySource(trimmed, nextSelection);
    const nextFormats = detection.formatHint
      ? { ...DEFAULT_PROXY_FORMATS, ...detection.formatHint }
      : DEFAULT_PROXY_FORMATS;
    const result = convertUniversalProxy(trimmed, nextSelection, nextFormats);
    if (result.kind === "github-repo") {
      void navigate(buildConverterPath(trimmed, nextSelection));
      return;
    }
    setSubmitted({ input: trimmed, sourceSelection: nextSelection, formats: nextFormats });
    setCopied(false);
  };

  const handlePaste = () => {
    void readTextFromClipboard().then((text) => {
      if (text === null) return;
      const trimmed = text.trim();
      setInput(trimmed);
      if (trimmed) {
        runConvert(trimmed, "auto");
      }
    });
  };

  const handleCopy = (text: string) => {
    void copyTextToClipboard(text).then((ok) => {
      if (!ok) return;
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 2000);
    });
  };

  const handleOpen = (url: string) => {
    void openAcceleratedUrl(url).catch((error) => {
      notifyOperationError("无法打开链接", error);
    });
  };

  const handleClear = () => {
    setInput("");
    setSubmitted(null);
    setCopied(false);
  };

  return (
    <Card>
      <CardContent className="space-y-2.5 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <ArrowUpRight className="h-4 w-4 shrink-0" />
            <h2 className="text-sm font-semibold">加速转换</h2>
            {input.trim() && <Badge variant="outline">{PROXY_SOURCE_LABELS[liveDetection.source]}</Badge>}
            <HelpTooltip label="加速转换说明">
              单一入口自动识别 GitHub、Docker 镜像与 SourceForge 下载链接；快速结果默认使用推荐节点（v4.gh-proxy.org），
              仓库解析、全部 4 条节点与容器配置片段请前往完整转换器。
            </HelpTooltip>
          </div>
          <Button type="button" variant="ghost" size="sm" onClick={() => void navigate(buildConverterPath(input))}>
            完整转换器
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-56 flex-1">
            <Input
              aria-label="快速加速转换输入"
              className={input ? "pr-10 font-mono text-xs" : "font-mono text-xs"}
              placeholder="粘贴 GitHub、Docker 镜像或 SourceForge 链接，回车快速转换…"
              value={input}
              onChange={(event) => {
                setInput(event.target.value);
                if (conversion?.kind === "error") {
                  setSubmitted(null);
                }
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  runConvert(input, "auto");
                }
              }}
            />
            {input && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="清空输入"
                className="absolute top-1/2 right-0.5 h-8 w-8 -translate-y-1/2"
                onClick={handleClear}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
          <Button type="button" variant="outline" size="icon" aria-label="粘贴剪贴板链接" onClick={handlePaste}>
            <ClipboardPaste className="h-4 w-4" />
          </Button>
          <Button type="button" onClick={() => runConvert(input, "auto")}>
            转换
          </Button>
        </div>

        {conversion?.kind === "error" && (
          <Alert variant="destructive">
            <AlertDescription>{conversion.message}</AlertDescription>
          </Alert>
        )}

        {conversion?.kind === "links" && recommended && (
          <div className="bg-muted/25 flex flex-wrap items-center gap-2 rounded-md border p-2.5">
            <Badge variant="success">{recommended.node.name}</Badge>
            <code className="min-w-44 flex-1 font-mono text-xs break-all select-all">{recommended.command}</code>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant={copied ? "default" : "outline"}
                onClick={() => handleCopy(recommended.command)}
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                复制
              </Button>
              {conversion.openable && (
                <Button type="button" size="sm" variant="outline" onClick={() => handleOpen(recommended.url)}>
                  <ExternalLink className="h-3.5 w-3.5" />
                  打开
                </Button>
              )}
              {conversion.ambiguous && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => runConvert(submitted?.input ?? input, "docker")}
                >
                  改按 Docker 转换
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => void navigate(buildConverterPath(submitted?.input ?? input, submitted?.sourceSelection))}
              >
                全部节点
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

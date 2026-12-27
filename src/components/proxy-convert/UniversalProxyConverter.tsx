import { useEffect, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Bookmark, ArrowRight, Check, ClipboardPaste, Copy, ExternalLink, X } from "@/components/ui/fluent-icons";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { GhProxyRepoInspector } from "@/components/home/GhProxyRepoInspector";
import { DockerConfigSnippets } from "@/components/proxy-convert/DockerConfigSnippets";
import { copyTextToClipboard, notifyOperationError, readTextFromClipboard } from "@/lib/feedback";
import { GH_PROXY_MODE_OPTIONS, type GhProxyMode } from "@/lib/gh-proxy";
import { openAcceleratedUrl } from "@/lib/gh-proxy-api";
import {
  convertUniversalProxy,
  DEFAULT_PROXY_FORMATS,
  detectProxySource,
  DOCKER_FORMAT_OPTIONS,
  PROXY_EXAMPLES_BY_SOURCE,
  PROXY_SOURCE_LABELS,
  PROXY_SOURCE_OPTIONS,
  SOURCEFORGE_FORMAT_OPTIONS,
  type DockerFormat,
  type ProxyFormatBySource,
  type ProxySource,
  type ProxySourceSelection,
  type SourceForgeFormat,
} from "@/lib/proxy-converter";

interface UniversalProxyConverterProps {
  initialInput?: string;
  initialSource?: ProxySourceSelection;
  onSelectStore?: () => void;
  favoritedGithubKeys?: Set<string>;
  favoriteBusy?: boolean;
  onFavoriteGithubRepo?: (target: { owner: string; repo: string }) => void;
}

interface SubmittedQuery {
  input: string;
  sourceSelection: ProxySourceSelection;
  formats: ProxyFormatBySource;
}

function buildInitialFormats(input: string, selection: ProxySourceSelection): ProxyFormatBySource {
  const hint = input.trim() ? detectProxySource(input, selection).formatHint : undefined;
  return hint ? { ...DEFAULT_PROXY_FORMATS, ...hint } : { ...DEFAULT_PROXY_FORMATS };
}

function formatOptionsForSource(source: ProxySource) {
  if (source === "docker") return DOCKER_FORMAT_OPTIONS;
  if (source === "sourceforge") return SOURCEFORGE_FORMAT_OPTIONS;
  return GH_PROXY_MODE_OPTIONS;
}

function copyLabelFor(source: ProxySource, format: string): string {
  if (source === "docker") return format === "raw" ? "复制镜像地址" : "复制拉取指令";
  if (source === "sourceforge") return format === "raw" ? "复制直链" : "复制指令";
  return format === "raw" ? "复制链接" : "复制指令";
}

function resultHeadingFor(source: ProxySource): string {
  if (source === "docker") return "Docker 镜像加速结果";
  if (source === "sourceforge") return "SourceForge 加速结果";
  return "GitHub 加速结果";
}

export function UniversalProxyConverter({
  initialInput = "",
  initialSource = "auto",
  onSelectStore,
  favoritedGithubKeys,
  favoriteBusy = false,
  onFavoriteGithubRepo,
}: UniversalProxyConverterProps) {
  const trimmedInitial = initialInput.trim();
  const [sourceSelection, setSourceSelection] = useState<ProxySourceSelection>(initialSource);
  const [input, setInput] = useState(initialInput);
  const [formats, setFormats] = useState<ProxyFormatBySource>(() => buildInitialFormats(initialInput, initialSource));
  const [submitted, setSubmitted] = useState<SubmittedQuery | null>(() =>
    trimmedInitial
      ? {
          input: trimmedInitial,
          sourceSelection: initialSource,
          formats: buildInitialFormats(trimmedInitial, initialSource),
        }
      : null,
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const liveDetection = detectProxySource(input, sourceSelection);
  const activeSource = liveDetection.source;
  const activeFormat = formats[activeSource];
  const formatOptions = formatOptionsForSource(activeSource);
  const examples = PROXY_EXAMPLES_BY_SOURCE[sourceSelection];

  const conversion = submitted
    ? convertUniversalProxy(submitted.input, submitted.sourceSelection, submitted.formats)
    : null;

  const recommendedOutput =
    conversion?.kind === "links"
      ? (conversion.links.find((item) => item.node.recommended) ?? conversion.links[0])
      : null;

  const applyConvert = (
    nextInput: string,
    nextSelection: ProxySourceSelection,
    baseFormats: ProxyFormatBySource,
    allowFormatHint: boolean,
  ) => {
    const detection = detectProxySource(nextInput, nextSelection);
    const nextFormats =
      allowFormatHint && detection.formatHint ? { ...baseFormats, ...detection.formatHint } : baseFormats;
    if (nextFormats !== baseFormats) {
      setFormats(nextFormats);
    }
    setSubmitted({ input: nextInput, sourceSelection: nextSelection, formats: nextFormats });
  };

  const handleCopy = (text: string, id: string) => {
    void copyTextToClipboard(text).then((ok) => {
      if (!ok) return;
      setCopiedId(id);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedId((current) => (current === id ? null : current));
        copyTimerRef.current = null;
      }, 2000);
    });
  };

  const handleOpen = (url: string) => {
    void openAcceleratedUrl(url).catch((error) => {
      notifyOperationError("无法打开链接", error);
    });
  };

  const handlePaste = () => {
    void readTextFromClipboard().then((text) => {
      if (text === null) return;
      const trimmed = text.trim();
      setInput(trimmed);
      if (trimmed) {
        applyConvert(trimmed, sourceSelection, formats, true);
      }
    });
  };

  const handleClear = () => {
    setInput("");
    setSubmitted(null);
    setCopiedId(null);
  };

  const handleSwitchSource = (nextSelection: ProxySourceSelection) => {
    setSourceSelection(nextSelection);
    if (input.trim()) {
      applyConvert(input, nextSelection, formats, false);
    }
  };

  const handleSwitchFormat = (nextFormat: string) => {
    if (!nextFormat) return;
    const nextFormats: ProxyFormatBySource =
      activeSource === "docker"
        ? { ...formats, docker: nextFormat as DockerFormat }
        : activeSource === "sourceforge"
          ? { ...formats, sourceforge: nextFormat as SourceForgeFormat }
          : { ...formats, github: nextFormat as GhProxyMode };
    setFormats(nextFormats);
    if (input.trim()) {
      setSubmitted({ input, sourceSelection, formats: nextFormats });
    }
  };

  const handleSwitchToDocker = () => {
    setSourceSelection("docker");
    applyConvert(input, "docker", formats, false);
  };

  const handleSwitchToGitClone = (repoUrl: string) => {
    const nextFormats: ProxyFormatBySource = { ...formats, github: "git" };
    setSourceSelection("github");
    setInput(repoUrl);
    setFormats(nextFormats);
    setSubmitted({ input: repoUrl, sourceSelection: "github", formats: nextFormats });
  };

  const showAmbiguousHint =
    (conversion?.kind === "links" || conversion?.kind === "github-repo") &&
    conversion.ambiguous &&
    sourceSelection === "auto";

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ToggleGroup
              type="single"
              size="sm"
              value={sourceSelection}
              aria-label="来源识别模式"
              onValueChange={(next) => {
                if (!next) return;
                if (next === "store") {
                  onSelectStore?.();
                  return;
                }
                handleSwitchSource(next as ProxySourceSelection);
              }}
            >
              {PROXY_SOURCE_OPTIONS.map((option) => (
                <ToggleGroupItem key={option.value} value={option.value}>
                  {option.label}
                </ToggleGroupItem>
              ))}
              {onSelectStore && <ToggleGroupItem value="store">微软商店</ToggleGroupItem>}
            </ToggleGroup>

            {input.trim() ? (
              <Badge variant="outline">
                {sourceSelection === "auto" ? "已自动识别：" : "已锁定："}
                {PROXY_SOURCE_LABELS[activeSource]}
              </Badge>
            ) : (
              <span className="text-muted-foreground text-xs">输入后自动识别 GitHub / Docker / SourceForge</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-56 flex-1">
              <Input
                aria-label="加速转换输入"
                className={input ? "pr-10 font-mono text-xs" : "font-mono text-xs"}
                placeholder="粘贴 GitHub 链接、Docker 镜像（如 nginx:latest / ghcr.io/...）或 SourceForge 链接…"
                value={input}
                onChange={(event) => {
                  const next = event.target.value;
                  setInput(next);
                  if (conversion?.kind === "error") {
                    setSubmitted(null);
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    applyConvert(input, sourceSelection, formats, true);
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
            <Button type="button" onClick={() => applyConvert(input, sourceSelection, formats, true)}>
              <ArrowRight className="h-4 w-4" />
              转换
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground text-xs">输出格式</span>
              <ToggleGroup
                type="single"
                size="sm"
                value={activeFormat}
                aria-label="输出格式"
                onValueChange={handleSwitchFormat}
              >
                {formatOptions.map((option) => (
                  <ToggleGroupItem key={option.value} value={option.value}>
                    {option.label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground text-xs">快捷示例：</span>
            {examples.map((example) => (
              <Button
                key={`${sourceSelection}-${example.label}`}
                type="button"
                variant="outline"
                size="sm"
                title={example.value}
                onClick={() => {
                  const nextSelection = example.source ?? sourceSelection;
                  const nextFormats = example.formatHint ? { ...formats, ...example.formatHint } : formats;
                  setInput(example.value);
                  setSourceSelection(nextSelection);
                  setFormats(nextFormats);
                  setSubmitted({ input: example.value, sourceSelection: nextSelection, formats: nextFormats });
                }}
              >
                {example.label}
              </Button>
            ))}
          </div>

          {showAmbiguousHint && (
            <div className="bg-muted/35 flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs">
              <span>
                检测到裸名称 <code className="font-mono">{submitted?.input.trim()}</code>，当前默认按{" "}
                <strong>GitHub 仓库</strong> 解析。
              </span>
              <Button type="button" variant="outline" size="sm" onClick={handleSwitchToDocker}>
                改按 Docker 镜像转换
              </Button>
            </div>
          )}

          {conversion?.kind === "links" && conversion.detail && (
            <div className="bg-muted/35 text-muted-foreground rounded-md border px-3 py-2 text-xs">
              {conversion.detail}
            </div>
          )}
        </CardContent>
      </Card>

      {conversion?.kind === "error" && (
        <Alert variant="destructive">
          <AlertDescription>{conversion.message}</AlertDescription>
        </Alert>
      )}

      {conversion?.kind === "links" && (
        <Card>
          <CardContent className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold">{resultHeadingFor(conversion.source)}</h2>
                <Badge variant="secondary" className="max-w-full font-mono text-xs break-all">
                  {conversion.targetLabel}
                </Badge>
              </div>
              {recommendedOutput && (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => handleCopy(recommendedOutput.command, "recommended-quick-copy")}
                >
                  {copiedId === "recommended-quick-copy" ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  一键复制推荐节点
                </Button>
              )}
            </div>

            <div className="responsive-panels">
              {conversion.links.map((item) => {
                const copyKey = `link-${item.node.id}`;
                const copied = copiedId === copyKey;
                return (
                  <div key={item.node.id} className="bg-muted/25 space-y-2.5 rounded-md border p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium">{item.node.name}</span>
                        {item.node.recommended && <Badge variant="success">推荐</Badge>}
                      </div>
                      <span className="text-muted-foreground text-xs">{item.node.desc}</span>
                    </div>
                    <code className="bg-card block rounded-md border px-2.5 py-2 font-mono text-xs break-all select-all">
                      {item.command}
                    </code>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant={copied ? "default" : "outline"}
                        onClick={() => handleCopy(item.command, copyKey)}
                      >
                        {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        {copyLabelFor(conversion.source, conversion.format)}
                      </Button>
                      {conversion.openable && (
                        <Button type="button" size="sm" variant="outline" onClick={() => handleOpen(item.url)}>
                          <ExternalLink className="h-3.5 w-3.5" />
                          打开
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {conversion?.kind === "links" && conversion.source === "docker" && conversion.dockerImage && (
        <DockerConfigSnippets
          key={conversion.dockerImage}
          image={conversion.dockerImage}
          copiedId={copiedId}
          onCopy={handleCopy}
        />
      )}

      {conversion?.kind === "github-repo" && (
        <Card>
          <CardContent className="p-4">
            <GhProxyRepoInspector
              key={`${conversion.target.owner}/${conversion.target.repo}@${conversion.target.tag ?? ""}:${conversion.target.isLatest ? "latest" : ""}`}
              target={conversion.target}
              copiedId={copiedId}
              onCopy={handleCopy}
              onOpenUrl={handleOpen}
              onSwitchToGitClone={handleSwitchToGitClone}
              headerActions={
                onFavoriteGithubRepo && (
                  <Button
                    type="button"
                    variant={
                      favoritedGithubKeys?.has(
                        `${conversion.target.owner.toLowerCase()}/${conversion.target.repo.toLowerCase()}`,
                      )
                        ? "secondary"
                        : "outline"
                    }
                    size="sm"
                    disabled={
                      favoriteBusy ||
                      favoritedGithubKeys?.has(
                        `${conversion.target.owner.toLowerCase()}/${conversion.target.repo.toLowerCase()}`,
                      )
                    }
                    onClick={() =>
                      onFavoriteGithubRepo({
                        owner: conversion.target.owner,
                        repo: conversion.target.repo,
                      })
                    }
                  >
                    <Bookmark className="h-3.5 w-3.5" />
                    {favoritedGithubKeys?.has(
                      `${conversion.target.owner.toLowerCase()}/${conversion.target.repo.toLowerCase()}`,
                    )
                      ? "已关注"
                      : "关注仓库"}
                  </Button>
                )
              }
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

import DOMPurify from "dompurify";
import { useEffect, useRef } from "react";
import type { RenderedGitHubMarkdown } from "@/lib/github-markdown";
import { cn } from "@/lib/utils";
import "@/components/ui/code-highlight.css";
import "./github-markdown.css";

interface GitHubMarkdownViewProps {
  rendered: RenderedGitHubMarkdown;
  className?: string;
  onOpenUrl: (url: string) => void;
  onSelectReadme?: (path: string) => void;
}

export function GitHubMarkdownView({ rendered, className, onOpenUrl, onSelectReadme }: GitHubMarkdownViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;

    const handleImageError = (event: Event) => {
      const target = event.target;
      if (!(target instanceof HTMLImageElement)) return;
      const fallback = target.getAttribute("data-fallback-src");
      if (fallback && target.src !== fallback) {
        target.removeAttribute("data-fallback-src");
        target.src = fallback;
      }
    };

    const handleClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest("a");
      if (!anchor || !root.contains(anchor)) return;

      const readmePath = anchor.getAttribute("data-readme-path");
      if (readmePath && onSelectReadme && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        onSelectReadme(readmePath);
        return;
      }

      const anchorSlug = anchor.getAttribute("data-readme-anchor");
      if (anchorSlug) {
        event.preventDefault();
        let decoded: string;
        try {
          decoded = decodeURIComponent(anchorSlug);
        } catch {
          decoded = anchorSlug;
        }
        const normalized = decoded.toLowerCase();
        const heading = Array.from(root.querySelectorAll("[data-heading-slug]")).find(
          (item) => item.getAttribute("data-heading-slug") === normalized,
        );
        heading?.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }

      const href = anchor.getAttribute("href");
      if (href && /^https?:\/\//i.test(href)) {
        event.preventDefault();
        onOpenUrl(href);
      }
    };

    root.addEventListener("error", handleImageError, true);
    root.addEventListener("click", handleClick);
    return () => {
      root.removeEventListener("error", handleImageError, true);
      root.removeEventListener("click", handleClick);
    };
  }, [onOpenUrl, onSelectReadme, rendered.html]);

  useEffect(() => {
    const root = containerRef.current;
    if (!root || rendered.mermaidBlocks.length === 0) return;

    const containers = Array.from(root.querySelectorAll<HTMLElement>("[data-mermaid-idx]"));
    if (containers.length === 0) return;

    let cancelled = false;

    void (async () => {
      try {
        const { renderAsync } = await import("pele/lazy");
        if (cancelled) return;
        for (const container of containers) {
          const rawIdx = container.getAttribute("data-mermaid-idx");
          const idx = rawIdx ? Number.parseInt(rawIdx, 10) : Number.NaN;
          const source = Number.isInteger(idx) ? rendered.mermaidBlocks[idx] : undefined;
          if (!source) continue;
          try {
            const { svg } = await renderAsync(source);
            if (cancelled) return;
            const diagramHost = document.createElement("div");
            diagramHost.className = "pele";
            diagramHost.innerHTML = DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true } });
            container.replaceChildren(diagramHost);
          } catch {
            // Keep the raw fenced source block when pele cannot parse a diagram type.
          }
        }
      } catch {
        // Keep fallback source blocks if lazy diagram loading fails.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [rendered.html, rendered.mermaidBlocks]);

  return (
    <div
      ref={containerRef}
      className={cn("gh-markdown-body", className)}
      dangerouslySetInnerHTML={{ __html: rendered.html }}
    />
  );
}

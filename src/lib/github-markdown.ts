import DOMPurify from "dompurify";
import { Marked } from "marked";
import { highlightCode } from "@/lib/code-highlight";
import { buildAcceleratedRawUrl, encodeFilePath, isReadmeFileName } from "@/lib/gh-proxy";

export interface GitHubMarkdownContext {
  owner: string;
  repo: string;
  ref: string;
  readmePath: string;
  proxyDomain: string;
  knownReadmes?: readonly string[];
}

export interface GitHubMarkdownOptions {
  softBreaksAsBr?: boolean;
}

export interface RenderedGitHubMarkdown {
  html: string;
  acceleratedImageCount: number;
  mermaidBlocks: string[];
}

const ACCELERATED_IMAGE_HOSTS = new Set([
  "raw.githubusercontent.com",
  "raw.github.com",
  "user-images.githubusercontent.com",
  "private-user-images.githubusercontent.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
  "camo.githubusercontent.com",
  "media.githubusercontent.com",
  "avatars.githubusercontent.com",
  "github.githubassets.com",
  "opengraph.githubassets.com",
]);

const FORBIDDEN_TAGS = [
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "form",
  "textarea",
  "select",
  "button",
  "link",
  "meta",
  "base",
  "template",
  "svg",
  "math",
  "noscript",
  "audio",
  "video",
  "canvas",
];

const ALLOWED_TAGS = [
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "br",
  "hr",
  "blockquote",
  "pre",
  "code",
  "span",
  "strong",
  "b",
  "em",
  "i",
  "del",
  "s",
  "ins",
  "mark",
  "sub",
  "sup",
  "kbd",
  "ul",
  "ol",
  "li",
  "dl",
  "dt",
  "dd",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "a",
  "img",
  "picture",
  "source",
  "details",
  "summary",
  "div",
  "center",
  "figure",
  "figcaption",
  "input",
];

const ALLOWED_ATTR = [
  "href",
  "src",
  "srcset",
  "alt",
  "title",
  "width",
  "height",
  "align",
  "colspan",
  "rowspan",
  "open",
  "media",
  "type",
  "class",
  "start",
  "checked",
  "disabled",
];

const ALIGN_VALUES = new Set(["left", "center", "right"]);
const ALIGN_TAGS = new Set(["p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "td", "th", "img", "table"]);
const CONTAINER_TAG_LINE = /^ {0,3}<\/?(?:div|center|details|summary)(?:\s+[^>]*)?>\s*$/i;

const ALERT_META: Record<string, { className: string; label: string }> = {
  NOTE: { className: "gh-md-alert-note", label: "说明" },
  TIP: { className: "gh-md-alert-tip", label: "提示" },
  IMPORTANT: { className: "gh-md-alert-important", label: "重要" },
  WARNING: { className: "gh-md-alert-warning", label: "警告" },
  CAUTION: { className: "gh-md-alert-caution", label: "注意" },
};

const CODE_LANG_MAP: Record<string, string> = {
  bash: "shell",
  sh: "shell",
  zsh: "shell",
  console: "shell",
  shell: "shell",
  powershell: "shell",
  ps1: "shell",
  cmd: "shell",
  bat: "shell",
  ts: "ts",
  typescript: "ts",
  tsx: "tsx",
  js: "js",
  javascript: "js",
  jsx: "tsx",
  mjs: "js",
  cjs: "js",
  json: "json",
  jsonc: "json",
  json5: "json",
  css: "css",
  scss: "css",
  less: "css",
  html: "html",
  htm: "html",
  xml: "html",
  svg: "html",
  rs: "rust",
  rust: "rust",
  py: "python",
  python: "python",
};

function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function safeDecodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function encodeRefPath(ref: string): string {
  return ref.split("/").map(encodeURIComponent).join("/");
}

function resolveRelativeRepoPath(baseFilePath: string, relativePath: string): string | null {
  if (!relativePath) return null;
  let cleaned = relativePath.trim().replace(/\\/g, "/");
  if (!cleaned) return null;
  const fromRoot = cleaned.startsWith("/");
  if (fromRoot) cleaned = cleaned.replace(/^\/+/, "");
  const baseParts = fromRoot
    ? []
    : baseFilePath.replace(/^\/+/, "").replace(/\\/g, "/").split("/").slice(0, -1).filter(Boolean);
  for (const segment of cleaned.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (baseParts.length === 0) return null;
      baseParts.pop();
    } else {
      baseParts.push(safeDecodeSegment(segment));
    }
  }
  return baseParts.length > 0 ? baseParts.join("/") : null;
}

function extractThemeClass(hash: string): "gh-md-dark-only" | "gh-md-light-only" | undefined {
  const lower = hash.toLowerCase();
  if (lower === "#gh-dark-mode-only") return "gh-md-dark-only";
  if (lower === "#gh-light-mode-only") return "gh-md-light-only";
  return undefined;
}

function matchReadmeTarget(filePath: string, knownReadmes?: readonly string[]): string | undefined {
  const lower = filePath.toLowerCase();
  const known = knownReadmes?.find((item) => item.toLowerCase() === lower);
  if (known) return known;
  const fileName = filePath.split("/").pop() ?? "";
  return isReadmeFileName(fileName) ? filePath : undefined;
}

function sanitizeDimension(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return /^(?:\d{1,5}(?:px|%)?|auto)$/i.test(trimmed) ? trimmed : null;
}

function sanitizeSpan(raw: string | null): string | null {
  if (!raw) return null;
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 100) return null;
  return String(parsed);
}

function normalizeCodeLang(rawInfo: string): string {
  const firstToken = rawInfo.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  return CODE_LANG_MAP[firstToken] ?? "plaintext";
}

export function slugifyHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s\-_]/gu, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function rewriteGitHubImageUrl(
  src: string,
  context: GitHubMarkdownContext,
): {
  acceleratedUrl: string;
  fallbackUrl: string;
  isAccelerated: boolean;
  themeClass?: "gh-md-dark-only" | "gh-md-light-only";
} {
  const trimmed = src.trim();
  if (!trimmed || /^(?:javascript|vbscript|file):/i.test(trimmed)) {
    return { acceleratedUrl: "", fallbackUrl: "", isAccelerated: false };
  }
  if (/^data:image\/(?:png|jpeg|jpg|gif|webp|avif|bmp);base64,/i.test(trimmed)) {
    return { acceleratedUrl: trimmed, fallbackUrl: "", isAccelerated: false };
  }
  if (/^data:/i.test(trimmed)) {
    return { acceleratedUrl: "", fallbackUrl: "", isAccelerated: false };
  }

  const normalized = trimmed.startsWith("//") ? `https:${trimmed}` : trimmed;
  if (/^https?:\/\//i.test(normalized)) {
    try {
      const parsed = new URL(normalized);
      const themeClass = extractThemeClass(parsed.hash);
      const host = parsed.hostname.toLowerCase();
      if (host === "github.com" || host === "www.github.com") {
        const blobMatch = parsed.pathname.match(/^\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/i);
        if (blobMatch) {
          const params = new URLSearchParams(parsed.search);
          params.delete("raw");
          const query = params.toString() ? `?${params.toString()}` : "";
          const rawUrl = `https://raw.githubusercontent.com/${blobMatch[1]}/${blobMatch[2]}/${blobMatch[3]}${query}`;
          return {
            acceleratedUrl: `https://${context.proxyDomain}/${rawUrl}`,
            fallbackUrl: rawUrl,
            isAccelerated: true,
            themeClass,
          };
        }
        if (
          /^\/[^/]+\/[^/]+\/releases\/(?:latest\/)?download\/.+$/i.test(parsed.pathname) ||
          /^\/[^/]+\/[^/]+\/assets\/.+$/i.test(parsed.pathname) ||
          /^\/user-attachments\/assets\/.+$/i.test(parsed.pathname)
        ) {
          const githubUrl = `https://github.com${parsed.pathname}${parsed.search}`;
          return {
            acceleratedUrl: `https://${context.proxyDomain}/${githubUrl}`,
            fallbackUrl: githubUrl,
            isAccelerated: true,
            themeClass,
          };
        }
        return {
          acceleratedUrl: `${parsed.origin}${parsed.pathname}${parsed.search}`,
          fallbackUrl: "",
          isAccelerated: false,
          themeClass,
        };
      }
      if (ACCELERATED_IMAGE_HOSTS.has(host)) {
        const targetHost = host === "raw.github.com" ? "raw.githubusercontent.com" : host;
        const targetUrl = `https://${targetHost}${parsed.pathname}${parsed.search}`;
        return {
          acceleratedUrl: `https://${context.proxyDomain}/${targetUrl}`,
          fallbackUrl: targetUrl,
          isAccelerated: true,
          themeClass,
        };
      }
      return {
        acceleratedUrl: `${parsed.origin}${parsed.pathname}${parsed.search}${themeClass ? "" : parsed.hash}`,
        fallbackUrl: "",
        isAccelerated: false,
        themeClass,
      };
    } catch {
      return { acceleratedUrl: "", fallbackUrl: "", isAccelerated: false };
    }
  }

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(normalized)) {
    return { acceleratedUrl: "", fallbackUrl: "", isAccelerated: false };
  }

  let pathPart = normalized;
  let hashPart = "";
  let queryPart = "";
  const hashIndex = pathPart.indexOf("#");
  if (hashIndex !== -1) {
    hashPart = pathPart.slice(hashIndex);
    pathPart = pathPart.slice(0, hashIndex);
  }
  const queryIndex = pathPart.indexOf("?");
  if (queryIndex !== -1) {
    queryPart = pathPart.slice(queryIndex);
    pathPart = pathPart.slice(0, queryIndex);
  }

  const themeClass = extractThemeClass(hashPart);
  const resolvedPath = resolveRelativeRepoPath(context.readmePath, pathPart);
  if (!resolvedPath) {
    return { acceleratedUrl: "", fallbackUrl: "", isAccelerated: false };
  }
  let cleanQuery = "";
  if (queryPart) {
    const params = new URLSearchParams(queryPart.slice(1));
    params.delete("raw");
    if (params.toString()) cleanQuery = `?${params.toString()}`;
  }
  const rawUrl = `${buildAcceleratedRawUrl(context.owner, context.repo, context.ref, resolvedPath)}${cleanQuery}`;
  return {
    acceleratedUrl: `https://${context.proxyDomain}/${rawUrl}`,
    fallbackUrl: rawUrl,
    isAccelerated: true,
    themeClass,
  };
}

function rewriteSrcset(srcset: string, context: GitHubMarkdownContext): { srcset: string; acceleratedCount: number } {
  let acceleratedCount = 0;
  const rewritten = srcset
    .split(/,(?=\s*\S)/)
    .map((entry) => {
      const trimmed = entry.trim();
      if (!trimmed) return "";
      const match = trimmed.match(/^(\S+)(\s+.*)?$/);
      if (!match) return "";
      const [, url, descriptor = ""] = match;
      const result = rewriteGitHubImageUrl(url, context);
      if (!result.acceleratedUrl) return "";
      if (result.isAccelerated) acceleratedCount += 1;
      return `${result.acceleratedUrl}${descriptor}`;
    })
    .filter(Boolean)
    .join(", ");
  return { srcset: rewritten, acceleratedCount };
}

export function rewriteGitHubLinkUrl(
  href: string,
  context: GitHubMarkdownContext,
): {
  href: string;
  isAnchor?: boolean;
  isBlocked?: boolean;
  readmeTarget?: string;
} {
  const trimmed = href.trim();
  if (!trimmed) return { href: "", isBlocked: true };
  if (trimmed.startsWith("#")) return { href: trimmed, isAnchor: true };
  if (/^(?:javascript|vbscript|data):/i.test(trimmed)) return { href: "", isBlocked: true };
  if (/^mailto:/i.test(trimmed)) return { href: trimmed };

  const normalized = trimmed.startsWith("//") ? `https:${trimmed}` : trimmed;
  if (/^https?:\/\//i.test(normalized)) {
    try {
      const parsed = new URL(normalized);
      const host = parsed.hostname.toLowerCase();
      if (host === "github.com" || host === "www.github.com") {
        const blobMatch = parsed.pathname.match(/^\/([^/]+)\/([^/]+)\/blob\/(.+)$/i);
        if (
          blobMatch &&
          blobMatch[1].toLowerCase() === context.owner.toLowerCase() &&
          blobMatch[2].toLowerCase() === context.repo.toLowerCase()
        ) {
          const rest = blobMatch[3];
          const encodedRefPrefix = `${encodeRefPath(context.ref || "HEAD")}/`;
          const rawRefPrefix = `${context.ref || "HEAD"}/`;
          let fileSubpath: string | null = null;
          if (rest.startsWith(encodedRefPrefix)) fileSubpath = rest.slice(encodedRefPrefix.length);
          else if (rest.startsWith(rawRefPrefix)) fileSubpath = rest.slice(rawRefPrefix.length);
          else {
            const firstSlash = rest.indexOf("/");
            if (firstSlash !== -1) fileSubpath = rest.slice(firstSlash + 1);
          }
          if (fileSubpath) {
            const decodedPath = fileSubpath.split("/").map(safeDecodeSegment).join("/");
            const readmeTarget = matchReadmeTarget(decodedPath, context.knownReadmes);
            if (readmeTarget) {
              return { href: parsed.href, readmeTarget };
            }
          }
        }
      }
      return { href: parsed.href };
    } catch {
      return { href: "", isBlocked: true };
    }
  }

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(normalized)) {
    return { href: "", isBlocked: true };
  }

  let pathPart = normalized;
  let hashPart = "";
  let queryPart = "";
  const hashIndex = pathPart.indexOf("#");
  if (hashIndex !== -1) {
    hashPart = pathPart.slice(hashIndex);
    pathPart = pathPart.slice(0, hashIndex);
  }
  const queryIndex = pathPart.indexOf("?");
  if (queryIndex !== -1) {
    queryPart = pathPart.slice(queryIndex);
    pathPart = pathPart.slice(0, queryIndex);
  }

  const resolvedPath = resolveRelativeRepoPath(context.readmePath, pathPart);
  if (!resolvedPath) {
    return { href: `https://github.com/${encodeURIComponent(context.owner)}/${encodeURIComponent(context.repo)}` };
  }
  const githubBlobUrl = `https://github.com/${encodeURIComponent(context.owner)}/${encodeURIComponent(context.repo)}/blob/${encodeRefPath(context.ref || "HEAD")}/${encodeFilePath(resolvedPath)}${queryPart}${hashPart}`;
  const readmeTarget = hashPart ? undefined : matchReadmeTarget(resolvedPath, context.knownReadmes);
  return { href: githubBlobUrl, readmeTarget };
}

const FINAL_EXTRA_ATTR = [
  "data-mermaid-idx",
  "data-fallback-src",
  "loading",
  "decoding",
  "referrerpolicy",
  "target",
  "rel",
  "data-readme-anchor",
  "data-readme-path",
  "data-heading-slug",
];

let sharedDomParser: DOMParser | null = null;
function getDomParser(): DOMParser {
  if (!sharedDomParser) sharedDomParser = new DOMParser();
  return sharedDomParser;
}

function postProcessHtml(
  sanitizedHtml: string,
  context: GitHubMarkdownContext,
  mermaidBlocks: string[],
): RenderedGitHubMarkdown {
  const doc = getDomParser().parseFromString(sanitizedHtml, "text/html");
  const slugCounts = new Map<string, number>();
  let acceleratedImageCount = 0;

  const processNode = (parent: Node) => {
    for (const node of Array.from(parent.childNodes)) {
      if (node.nodeType === Node.COMMENT_NODE) {
        node.remove();
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue;

      let el = node as Element;
      let tag = el.tagName.toLowerCase();

      if (tag === "center") {
        const div = doc.createElement("div");
        div.setAttribute("align", "center");
        while (el.firstChild) div.appendChild(el.firstChild);
        el.parentNode?.replaceChild(div, el);
        el = div;
        tag = "div";
      }

      if (tag === "input") {
        if ((el.getAttribute("type") ?? "").toLowerCase() !== "checkbox") {
          el.remove();
          continue;
        }
        const checked = el.hasAttribute("checked");
        el.setAttribute("type", "checkbox");
        el.setAttribute("disabled", "");
        if (checked) el.setAttribute("checked", "");
        const parentLi = el.parentElement;
        if (parentLi && parentLi.tagName.toLowerCase() === "li") {
          parentLi.classList.add("task-list-item");
          const parentList = parentLi.parentElement;
          if (parentList && parentList.tagName.toLowerCase() === "ul") {
            parentList.classList.add("contains-task-list");
          }
        }
        continue;
      }

      const rawClass = el.getAttribute("class") ?? "";
      const insideCodeHighlight = Boolean(el.closest("pre.code-highlight"));
      if (rawClass) {
        let kept: string[] = [];
        if (tag === "pre") {
          kept = rawClass
            .split(/\s+/)
            .filter((cls) => cls === "code-highlight" || /^language-[a-z0-9_+-]+$/i.test(cls));
        } else if (tag === "code") {
          kept = rawClass.split(/\s+/).filter((cls) => /^language-[a-z0-9_+-]+$/i.test(cls));
        } else if (tag === "span" && insideCodeHighlight) {
          kept = rawClass.split(/\s+/).filter((cls) => /^th-[a-z0-9-]+$/i.test(cls));
        } else if (tag === "div") {
          kept = rawClass.split(/\s+/).filter((cls) => cls === "gh-md-mermaid");
        } else if (tag === "ul" || tag === "li") {
          kept = rawClass.split(/\s+/).filter((cls) => cls === "contains-task-list" || cls === "task-list-item");
        }
        if (kept.length > 0) el.setAttribute("class", kept.join(" "));
        else el.removeAttribute("class");
      }

      const rawAlign = el.getAttribute("align");
      if (rawAlign) {
        const align = rawAlign.trim().toLowerCase();
        if (ALIGN_TAGS.has(tag) && ALIGN_VALUES.has(align)) el.setAttribute("align", align);
        else el.removeAttribute("align");
      }

      if (tag === "ol") {
        const start = el.getAttribute("start");
        if (start && !/^\d{1,6}$/.test(start.trim())) el.removeAttribute("start");
      }

      if (tag === "td" || tag === "th") {
        const colspan = sanitizeSpan(el.getAttribute("colspan"));
        const rowspan = sanitizeSpan(el.getAttribute("rowspan"));
        if (colspan) el.setAttribute("colspan", colspan);
        else el.removeAttribute("colspan");
        if (rowspan) el.setAttribute("rowspan", rowspan);
        else el.removeAttribute("rowspan");
      }

      if (tag === "img") {
        const rawSrc = el.getAttribute("src");
        if (!rawSrc) {
          el.remove();
          continue;
        }
        const rewritten = rewriteGitHubImageUrl(rawSrc, context);
        if (!rewritten.acceleratedUrl) {
          el.remove();
          continue;
        }
        el.setAttribute("src", rewritten.acceleratedUrl);
        if (rewritten.isAccelerated) acceleratedImageCount += 1;
        if (rewritten.fallbackUrl && rewritten.fallbackUrl !== rewritten.acceleratedUrl) {
          el.setAttribute("data-fallback-src", rewritten.fallbackUrl);
        }
        if (rewritten.themeClass) el.classList.add(rewritten.themeClass);
        const width = sanitizeDimension(el.getAttribute("width"));
        const height = sanitizeDimension(el.getAttribute("height"));
        if (width) el.setAttribute("width", width);
        else el.removeAttribute("width");
        if (height) el.setAttribute("height", height);
        else el.removeAttribute("height");
        el.setAttribute("loading", "lazy");
        el.setAttribute("decoding", "async");
        el.setAttribute("referrerpolicy", "no-referrer");
        continue;
      }

      if (tag === "source") {
        const rawSrcset = el.getAttribute("srcset");
        if (!rawSrcset) {
          el.remove();
          continue;
        }
        const rewritten = rewriteSrcset(rawSrcset, context);
        if (!rewritten.srcset) {
          el.remove();
          continue;
        }
        el.setAttribute("srcset", rewritten.srcset);
        acceleratedImageCount += rewritten.acceleratedCount;
        const media = el.getAttribute("media");
        if (media && !/^[\w\s():,.-]+$/.test(media.trim())) el.removeAttribute("media");
        const type = el.getAttribute("type");
        if (type && !/^image\/[a-z0-9.+-]+$/i.test(type.trim())) el.removeAttribute("type");
        continue;
      }

      if (tag === "a") {
        const rawHref = el.getAttribute("href");
        if (rawHref) {
          const rewritten = rewriteGitHubLinkUrl(rawHref, context);
          if (rewritten.isBlocked || !rewritten.href) {
            el.removeAttribute("href");
          } else {
            el.setAttribute("href", rewritten.href);
            if (rewritten.isAnchor) {
              el.setAttribute("data-readme-anchor", rewritten.href.slice(1));
            } else {
              el.setAttribute("target", "_blank");
              el.setAttribute("rel", "noopener noreferrer");
              if (rewritten.readmeTarget) {
                el.setAttribute("data-readme-path", rewritten.readmeTarget);
              }
            }
          }
        }
      }

      processNode(el);

      if (/^h[1-6]$/.test(tag)) {
        const baseSlug = slugifyHeading(el.textContent ?? "");
        if (baseSlug) {
          const seen = slugCounts.get(baseSlug) ?? 0;
          slugCounts.set(baseSlug, seen + 1);
          el.setAttribute("data-heading-slug", seen === 0 ? baseSlug : `${baseSlug}-${seen}`);
        }
      }

      if (tag === "blockquote") {
        const firstEl = el.firstElementChild;
        if (firstEl && firstEl.tagName.toLowerCase() === "p") {
          const firstChild = firstEl.firstChild;
          if (firstChild && firstChild.nodeType === Node.TEXT_NODE) {
            const text = firstChild.textContent ?? "";
            const alertMatch = text.match(/^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(?:\n|$)/i);
            if (alertMatch) {
              const meta = ALERT_META[alertMatch[1].toUpperCase()];
              if (meta) {
                el.setAttribute("class", `gh-md-alert ${meta.className}`);
                firstChild.textContent = text.slice(alertMatch[0].length);
                const titleEl = doc.createElement("p");
                titleEl.setAttribute("class", "gh-md-alert-title");
                titleEl.textContent = meta.label;
                el.insertBefore(titleEl, firstEl);
                if (!firstEl.textContent?.trim() && firstEl.children.length === 0) {
                  firstEl.remove();
                }
              }
            }
          }
        }
      }
    }
  };

  processNode(doc.body);

  for (const table of Array.from(doc.body.querySelectorAll("table"))) {
    if (table.parentElement?.classList.contains("gh-md-table-wrap")) continue;
    const wrapper = doc.createElement("div");
    wrapper.setAttribute("class", "gh-md-table-wrap");
    table.parentNode?.insertBefore(wrapper, table);
    wrapper.appendChild(table);
  }

  return {
    html: doc.body.innerHTML,
    acceleratedImageCount,
    mermaidBlocks,
  };
}

function normalizeGitHubHtmlBlocks(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let activeFence: { char: string; len: number } | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const fenceMatch = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!activeFence) {
        activeFence = { char: marker[0], len: marker.length };
      } else if (
        marker[0] === activeFence.char &&
        marker.length >= activeFence.len &&
        /^\s*$/.test(line.slice(fenceMatch[0].length))
      ) {
        activeFence = null;
      }
      out.push(line);
      continue;
    }
    if (!activeFence && CONTAINER_TAG_LINE.test(line)) {
      if (out.length > 0 && out[out.length - 1].trim() !== "") out.push("");
      out.push(line);
      if (i + 1 < lines.length && lines[i + 1].trim() !== "") out.push("");
      continue;
    }
    out.push(line);
  }
  return out.join("\n");
}

export function renderGitHubMarkdown(
  markdown: string,
  context: GitHubMarkdownContext,
  options: GitHubMarkdownOptions = {},
): RenderedGitHubMarkdown {
  const mermaidBlocks: string[] = [];
  const marked = new Marked({
    gfm: true,
    breaks: Boolean(options.softBreaksAsBr),
    renderer: {
      code({ text, lang }) {
        const rawInfo = lang ?? "";
        const firstToken = rawInfo.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
        if (firstToken === "mermaid") {
          const idx = mermaidBlocks.push(text) - 1;
          return `<div class="gh-md-mermaid" data-mermaid-idx="${idx}"><pre class="code-highlight"><code class="language-mermaid">${escapeHtml(text)}</code></pre></div>\n`;
        }
        const mappedLang = normalizeCodeLang(rawInfo);
        const safeLangClass = /^[a-z0-9_+-]+$/i.test(firstToken) ? firstToken : mappedLang;
        return `<pre class="code-highlight"><code class="language-${safeLangClass}">${highlightCode(text, mappedLang)}</code></pre>\n`;
      },
      tablecell({ tokens, header, align }) {
        const tag = header ? "th" : "td";
        const alignAttr = align ? ` align="${align}"` : "";
        return `<${tag}${alignAttr}>${this.parser.parseInline(tokens)}</${tag}>\n`;
      },
    },
  });

  const rawHtml = marked.parse(normalizeGitHubHtmlBlocks(markdown), { async: false }) as string;
  const cleanHtml = DOMPurify.sanitize(rawHtml, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    FORBID_TAGS: FORBIDDEN_TAGS,
    ALLOW_DATA_ATTR: false,
    ADD_ATTR: ["data-mermaid-idx"],
  });

  const processed = postProcessHtml(cleanHtml, context, mermaidBlocks);
  return {
    ...processed,
    html: DOMPurify.sanitize(processed.html, {
      ALLOWED_TAGS,
      ALLOWED_ATTR,
      FORBID_TAGS: FORBIDDEN_TAGS,
      ALLOW_DATA_ATTR: false,
      ADD_ATTR: FINAL_EXTRA_ATTR,
    }),
  };
}

export type GhProxyMode = "raw" | "git" | "wget" | "curl";

export type GhProxyNodeId = "cf" | "hk" | "v6" | "cdn";

export interface GhProxyNode {
  id: GhProxyNodeId;
  name: string;
  domain: string;
  desc: string;
  recommended?: boolean;
}

export const GH_PROXY_NODES: readonly GhProxyNode[] = [
  {
    id: "cf",
    name: "Cloudflare (v4)",
    domain: "gh-proxy.org",
    desc: "主站节点 · 全球分发",
  },
  {
    id: "hk",
    name: "Cloudflare (v4) 优选",
    domain: "v4.gh-proxy.org",
    desc: "优选节点 · 仅 IPv4",
    recommended: true,
  },
  {
    id: "v6",
    name: "Cloudflare (v4/v6)",
    domain: "v6.gh-proxy.org",
    desc: "优选节点 · 支持 IPv6 / IPv4",
  },
  {
    id: "cdn",
    name: "自建节点 v4",
    domain: "cdn.gh-proxy.org",
    desc: "自建节点 · 仅 IPv4",
  },
];

export const GH_PROXY_MODE_OPTIONS: readonly { value: GhProxyMode; label: string }[] = [
  { value: "raw", label: "原始链接" },
  { value: "git", label: "Git Clone" },
  { value: "wget", label: "Wget" },
  { value: "curl", label: "cURL" },
];

export interface GhProxyExample {
  label: string;
  url: string;
  mode: GhProxyMode;
}

export const GH_PROXY_EXAMPLES: readonly GhProxyExample[] = [
  {
    label: "仓库 Releases 解析",
    url: "https://github.com/dyang886/Game-Cheats-Manager",
    mode: "raw",
  },
  {
    label: "Release 资产包",
    url: "https://github.com/WJQSERVER-STUDIO/ghproxy/releases/download/4.3.4/ghproxy-linux-amd64.tar.gz",
    mode: "raw",
  },
  {
    label: "分支源码 (Zip)",
    url: "https://github.com/WJQSERVER-STUDIO/ghproxy/archive/refs/heads/main.zip",
    mode: "raw",
  },
  {
    label: "Raw 原始文件",
    url: "https://raw.githubusercontent.com/WJQSERVER-STUDIO/ghproxy/main/config/config.toml",
    mode: "raw",
  },
  {
    label: "Git 仓库克隆",
    url: "https://github.com/WJQSERVER-STUDIO/ghproxy.git",
    mode: "git",
  },
];

export interface GhProxyRepoTarget {
  owner: string;
  repo: string;
  tag?: string;
  isLatest?: boolean;
}

export interface GhProxyNodeOutput {
  node: GhProxyNode;
  url: string;
  command: string;
}

export type GhProxyConversionResult =
  | { kind: "error"; message: string }
  | { kind: "repo"; normalizedUrl: string; target: GhProxyRepoTarget }
  | { kind: "links"; normalizedUrl: string; targetUrl: string; mode: GhProxyMode; links: GhProxyNodeOutput[] };

const SUPPORTED_URL_PATTERNS: readonly RegExp[] = [
  /^(?:https?:\/\/)?api\.github\.com\/.*$/,
  /^(?:https?:\/\/)?gist\.(?:githubusercontent|github)\.com\/([^/]+)\/([^/]+)\/raw(?:\/.*)?$/,
  /^(?:https?:\/\/)?codeload\.github\.com\/.+$/,
  /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/]+)\/([^/]+)\/(?:commit|commits|pull|compare)\/.+?\.(?:patch|diff)(?:[/?].*)?$/i,
  /^(?:https?:\/\/)?patch-diff\.githubusercontent\.com\/raw\/[^/]+\/[^/]+\/.+?\.(?:patch|diff)(?:[/?].*)?$/i,
  /^(?:https?:\/\/)?github\.com\/([^/]+)\/([^/]+)\/(?:commits(?:\/.*)?|releases|tags)\.atom(?:\?.*)?$/,
  /^(?:https?:\/\/)?github\.com\/([^/]+)\/([^/]+)\/(?:actions(?:\/runs\/\d+)?|suites\/\d+)\/artifacts\/\d+(?:\.zip)?(?:[/?].*)?$/,
  /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/]+)\/([^/]+)\/(?:releases\/(?:latest\/)?download\/.+|archive\/.+|(?:blob|raw)\/[^/]+\/.+)$/,
  /^(?:https?:\/\/)?(?:www\.)?github\.com\/(?:[^/]+\/[^/]+\/(?:assets\/\d+\/[^/?#]+|files\/\d+\/[^/?#]+)|user-attachments\/(?:assets\/[^/?#]+|files\/\d+\/[^/?#]+))(?:\?.*)?$/i,
  /^(?:https?:\/\/)?github\.com\/([^/]+)\/([^/]+)\/(?:info|git-).*$/,
  /^(?:https?:\/\/)?raw\.github(?:usercontent)?\.com\/([^/]+)\/([^/]+)\/.*$/,
  /^(?:https?:\/\/)?(github|opengraph)\.githubassets\.com\/([^/]+)\/.+?$/,
  /^(?:https?:\/\/)?(?:github-(?:production-[a-z0-9-]+|cloud)\.s3\.amazonaws\.com|(?:release-assets|objects|desktop|(?:private-)?user-images|media|camo)\.githubusercontent\.com)\/.+$/i,
  /^(?:https?:\/\/)?nightly\.link\/([^/]+)\/([^/]+)\/(?:.*\.zip|.*\/artifacts\/\d+)(?:\?.*)?$/,
  /^(?:https?:\/\/)?productionresultssa\d+\.blob\.core\.windows\.net\/actions-results\/.*$/,
  /^(?:https?:\/\/)?avatars\.githubusercontent\.com\/.*$/,
  /^(?:https?:\/\/)?central\.github\.com\/(?:api\/)?deployments\/.+$/i,
  /^(?:https?:\/\/)?(?:www\.)?gh\.io(?:\/.*)?$/,
];

const RESERVED_GITHUB_OWNERS = new Set([
  "features",
  "about",
  "pricing",
  "security",
  "login",
  "join",
  "explore",
  "topics",
  "trending",
  "marketplace",
  "organizations",
  "docs",
  "blog",
  "assets",
  "api",
  "admin",
  "settings",
  "site",
  "contact",
  "customer-stories",
  "user-attachments",
  "_astro",
]);

const CLI_FLAGS_WITH_VALUE = new Set([
  "-b",
  "--branch",
  "--depth",
  "--filter",
  "--origin",
  "-o",
  "--output",
  "--output-document",
  "-O",
  "-P",
  "--directory-prefix",
  "-H",
  "--header",
  "-u",
  "--user",
  "-X",
  "--request",
  "-d",
  "--data",
  "--data-raw",
  "-A",
  "--user-agent",
  "-e",
  "--referer",
  "-t",
  "--tries",
]);

const COMMON_BRANCHES = ["main", "master", "dev", "develop", "next", "nightly", "canary", "beta", "release"];

const README_DOC_EXTS = new Set(["md", "markdown", "mdown", "mkd", "mkdn", "mdx", "txt", "rst", "adoc"]);
const README_EXCLUDED_EXTS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "svg",
  "webp",
  "avif",
  "ico",
  "bmp",
  "pdf",
  "zip",
  "tar",
  "gz",
  "bz2",
  "xz",
  "7z",
  "rar",
  "exe",
  "dmg",
  "apk",
  "deb",
  "rpm",
  "json",
  "yml",
  "yaml",
  "toml",
  "xml",
  "ini",
  "cfg",
  "conf",
  "lock",
  "js",
  "mjs",
  "cjs",
  "ts",
  "tsx",
  "jsx",
  "css",
  "scss",
  "less",
  "html",
  "htm",
  "sh",
  "bash",
  "ps1",
  "bat",
  "py",
  "rb",
  "go",
  "rs",
  "java",
  "c",
  "cpp",
  "h",
  "cs",
  "php",
]);

function stripCliCommandPrefix(input: string): string {
  const prefixMatch = input.match(/^(?:git\s+clone|wget|curl)\s+/i);
  if (!prefixMatch) return input;
  const remainder = input.slice(prefixMatch[0].length).trim();
  const tokens = remainder.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === "--") {
      return tokens[i + 1] ?? "";
    }
    if (CLI_FLAGS_WITH_VALUE.has(token)) {
      i += 1;
      continue;
    }
    if (token.startsWith("-")) {
      continue;
    }
    return token;
  }
  return "";
}

function encodeRefPath(ref: string): string {
  return ref.split("/").map(encodeURIComponent).join("/");
}

function safeDecodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function encodeFilePath(filePath: string): string {
  return filePath
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(safeDecodeSegment(segment)))
    .join("/");
}

export function detectInputModeHint(rawInput: string): GhProxyMode | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;
  if (
    /^git\s+clone\s+/i.test(trimmed) ||
    /^git@github\.com:/i.test(trimmed) ||
    /^ssh:\/\/git@github\.com\//i.test(trimmed)
  ) {
    return "git";
  }
  return null;
}

export function normalizeGhProxyInput(rawInput: string): string {
  let value = rawInput.trim();
  if (!value) return "";
  value = stripCliCommandPrefix(value).trim();
  value = value.replace(/^["']|["']$/g, "").trim();
  if (!value) return "";

  const sshMatch = value.match(/^(?:git@github\.com:|ssh:\/\/git@github\.com\/)([^/]+)\/(.+?)(?:\.git)?\/?$/i);
  if (sshMatch) {
    value = `https://github.com/${sshMatch[1]}/${sshMatch[2]}.git`;
  }

  let previous = "";
  while (value !== previous) {
    previous = value;
    value = value.replace(/^(?:https?:\/+)?(?:[a-zA-Z0-9-]+\.)?gh-proxy\.(?:com|org)\/+/i, "");
  }
  if (!value) return "";

  if (/^https?:/i.test(value)) {
    value = value.replace(/^(https?):\/+/i, (_, proto: string) => `${proto.toLowerCase()}://`);
  } else {
    const firstSegment = value.split("/")[0] ?? "";
    if (value.includes("/") && !firstSegment.includes(".")) {
      value = `https://github.com/${value.replace(/^\/+/, "")}`;
    } else {
      value = `https://${value}`;
    }
  }

  try {
    const parsed = new URL(value);
    if (parsed.hostname === "www.github.com") {
      parsed.hostname = "github.com";
    }
    return `${parsed.origin}${parsed.pathname}${parsed.search}`;
  } catch {
    return value;
  }
}

export function isSupportedAccelerationUrl(url: string): boolean {
  if (!url) return false;
  let normalized = url.trim();
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    if (parsed.hostname === "www.github.com") {
      parsed.hostname = "github.com";
    }
    normalized = `${parsed.origin}${parsed.pathname}${parsed.search}`;
  } catch {
    return false;
  }
  return SUPPORTED_URL_PATTERNS.some((pattern) => pattern.test(normalized));
}

export function parseGithubRepoTarget(url: string): GhProxyRepoTarget | null {
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== "github.com" && parsed.hostname !== "www.github.com") return null;
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (segments.length < 2) return null;
    const owner = segments[0];
    if (RESERVED_GITHUB_OWNERS.has(owner.toLowerCase())) return null;
    const repo = segments[1].replace(/\.git$/i, "");
    if (!repo) return null;

    if (segments.length === 2 || (segments.length === 3 && segments[2].toLowerCase() === "releases")) {
      return { owner, repo };
    }
    if (segments.length === 4 && segments[2].toLowerCase() === "releases" && segments[3].toLowerCase() === "latest") {
      return { owner, repo, isLatest: true };
    }
    if (segments.length >= 5 && segments[2].toLowerCase() === "releases" && segments[3].toLowerCase() === "tag") {
      const rawTag = segments.slice(4).join("/");
      const decodedTag = safeDecodeSegment(rawTag);
      return decodedTag ? { owner, repo, tag: decodedTag } : null;
    }
    return null;
  } catch {
    return null;
  }
}

export function buildAcceleratedUrl(domain: string, targetUrl: string): string {
  return `https://${domain}/${targetUrl}`;
}

export function convertGhProxyUrl(rawInput: string, mode: GhProxyMode): GhProxyConversionResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { kind: "error", message: "请输入 GitHub 相关链接" };
  }
  const normalizedUrl = normalizeGhProxyInput(trimmed);
  if (!normalizedUrl) {
    return { kind: "error", message: "请输入 GitHub 相关链接" };
  }

  const repoTarget = parseGithubRepoTarget(normalizedUrl);
  if (mode !== "git" && repoTarget) {
    return { kind: "repo", normalizedUrl, target: repoTarget };
  }

  try {
    const parsed = new URL(normalizedUrl);
    const canonical = `${parsed.origin}${parsed.pathname}${parsed.search}`;
    let targetUrl = canonical;

    if (mode === "git") {
      if (parsed.hostname !== "github.com" && parsed.hostname !== "www.github.com") {
        return { kind: "error", message: "Git Clone 仅支持 github.com 的仓库链接" };
      }
      const segments = parsed.pathname.split("/").filter(Boolean);
      if (segments.length < 2 || RESERVED_GITHUB_OWNERS.has(segments[0].toLowerCase())) {
        return { kind: "error", message: "Git Clone 需要有效的仓库链接（例如 owner/repo）" };
      }
      const owner = segments[0];
      const repo = segments[1].replace(/\.git$/i, "");
      if (!repo) {
        return { kind: "error", message: "Git Clone 需要有效的仓库链接（例如 owner/repo）" };
      }
      targetUrl = `https://github.com/${owner}/${repo}.git`;
    } else if (!isSupportedAccelerationUrl(canonical)) {
      return {
        kind: "error",
        message:
          "请输入受支持的 GitHub 加速链接（仓库、Releases、Raw/Blob、Archive、Actions 产物、Patch/Diff、Atom、Gist Raw、API、nightly.link、gh.io 等）",
      };
    }

    const links: GhProxyNodeOutput[] = GH_PROXY_NODES.map((node) => {
      const url = buildAcceleratedUrl(node.domain, targetUrl);
      const command =
        mode === "git"
          ? `git clone ${url}`
          : mode === "wget"
            ? `wget "${url}"`
            : mode === "curl"
              ? `curl -LO "${url}"`
              : url;
      return { node, url, command };
    });

    return { kind: "links", normalizedUrl, targetUrl, mode, links };
  } catch {
    return {
      kind: "error",
      message:
        "请输入受支持的 GitHub 加速链接（仓库、Releases、Raw/Blob、Archive、Actions 产物、Patch/Diff、Atom、Gist Raw、API、nightly.link、gh.io 等）",
    };
  }
}

export function buildGithubRepoUrl(target: GhProxyRepoTarget): string {
  const base = `https://github.com/${target.owner}/${target.repo}`;
  if (target.tag) return `${base}/releases/tag/${encodeRefPath(target.tag)}`;
  if (target.isLatest) return `${base}/releases/latest`;
  return base;
}

export function buildTagSourceUrls(owner: string, repo: string, tag: string): { zipUrl: string; tarUrl: string } {
  const encOwner = encodeURIComponent(owner);
  const encRepo = encodeURIComponent(repo);
  const encTag = encodeRefPath(tag);
  return {
    zipUrl: `https://github.com/${encOwner}/${encRepo}/archive/refs/tags/${encTag}.zip`,
    tarUrl: `https://github.com/${encOwner}/${encRepo}/archive/refs/tags/${encTag}.tar.gz`,
  };
}

export function buildBranchArchiveLinks(owner: string, repo: string, branch: string | null) {
  const encOwner = encodeURIComponent(owner);
  const encRepo = encodeURIComponent(repo);
  const normalizedBranch = branch?.trim() || null;
  const archiveBase = normalizedBranch
    ? `https://github.com/${encOwner}/${encRepo}/archive/refs/heads/${encodeRefPath(normalizedBranch)}`
    : `https://github.com/${encOwner}/${encRepo}/archive/HEAD`;
  const safeName = (normalizedBranch || "HEAD").replace(/\//g, "-");
  return {
    branch: normalizedBranch,
    zipName: `${repo}-${safeName}.zip`,
    tarName: `${repo}-${safeName}.tar.gz`,
    zipUrl: `${archiveBase}.zip`,
    tarUrl: `${archiveBase}.tar.gz`,
  };
}

export function buildBranchGitCloneCommand(
  domain: string,
  owner: string,
  repo: string,
  branch: string | null,
  defaultBranch: string | null,
): string {
  const cloneUrl = `https://${domain}/https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}.git`;
  const selected = branch?.trim() || null;
  const def = defaultBranch?.trim() || null;
  if (selected && selected !== def) {
    const quotedBranch = /^[\w./@-]+$/.test(selected) ? selected : `"${selected.replace(/(["\\$`])/g, "\\$1")}"`;
    return `git clone -b ${quotedBranch} ${cloneUrl}`;
  }
  return `git clone ${cloneUrl}`;
}

export function buildAcceleratedRawUrl(
  owner: string,
  repo: string,
  branch: string | null,
  filePath: string,
  domain?: string,
): string {
  const encOwner = encodeURIComponent(owner);
  const encRepo = encodeURIComponent(repo);
  const encRef = branch?.trim() ? encodeRefPath(branch.trim()) : "HEAD";
  const rawUrl = `https://raw.githubusercontent.com/${encOwner}/${encRepo}/${encRef}/${encodeFilePath(filePath)}`;
  return domain ? buildAcceleratedUrl(domain, rawUrl) : rawUrl;
}

export function buildGithubBlobUrl(owner: string, repo: string, branch: string | null, filePath: string): string {
  const encOwner = encodeURIComponent(owner);
  const encRepo = encodeURIComponent(repo);
  const encRef = branch?.trim() ? encodeRefPath(branch.trim()) : "HEAD";
  return `https://github.com/${encOwner}/${encRepo}/blob/${encRef}/${encodeFilePath(filePath)}`;
}

export function sortBranches(branches: readonly string[], defaultBranch: string | null): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  const def = defaultBranch?.trim() || null;
  if (def) {
    seen.add(def);
    result.push(def);
  }
  const rest: string[] = [];
  for (const raw of branches) {
    const name = raw.trim();
    if (name && !seen.has(name)) {
      seen.add(name);
      rest.push(name);
    }
  }
  rest.sort((a, b) => {
    const ai = COMMON_BRANCHES.indexOf(a.toLowerCase());
    const bi = COMMON_BRANCHES.indexOf(b.toLowerCase());
    if (ai !== -1 && bi !== -1) return ai - bi;
    if (ai !== -1) return -1;
    if (bi !== -1) return 1;
    return a.localeCompare(b);
  });
  return [...result, ...rest];
}

export function isReadmeFileName(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed || trimmed.includes("/")) return false;
  const lower = trimmed.toLowerCase();
  if (!lower.startsWith("readme") || (lower.length > 6 && !/^[._-]/.test(lower.slice(6)))) return false;
  const lastDot = lower.lastIndexOf(".");
  if (lastDot === -1) return true;
  const ext = lower.slice(lastDot + 1);
  if (!ext) return false;
  if (README_DOC_EXTS.has(ext)) return true;
  if (README_EXCLUDED_EXTS.has(ext)) return false;
  return /^[a-z]{2,4}(?:-[a-z0-9]{2,4})?$/.test(ext);
}

export function detectReadmeLanguageTag(filePath: string): string | undefined {
  const fileName = filePath.split("/").pop() || filePath;
  const stem = fileName.toLowerCase().replace(/\.(md|markdown|mdown|mkd|mkdn|mdx|txt|rst|adoc)$/i, "");
  const lowerPath = filePath.toLowerCase();
  if (/(?:[._-]|^)(?:zh[-_]?tw|zh[-_]?hk|zh[-_]?hant|cht|tw|hk)(?:[._-]|$)/.test(stem) || /繁[体體]/.test(fileName)) {
    return "繁體中文";
  }
  if (
    /(?:[._-]|^)(?:zh[-_]?cn|zh[-_]?hans|zh|cn|chs)(?:[._-]|$)/.test(stem) ||
    /中文|简体/.test(fileName) ||
    /(?:^|\/)(?:zh|zh-cn|zh_cn|cn)\/readme/i.test(lowerPath)
  ) {
    return "中文";
  }
  if (
    /(?:[._-]|^)(?:en[-_]?us|en[-_]?gb|en|english)(?:[._-]|$)/.test(stem) ||
    /(?:^|\/)(?:en|en-us)\/readme/i.test(lowerPath)
  ) {
    return "EN";
  }
  if (/(?:[._-]|^)(?:ja[-_]?jp|ja|jp|japanese)(?:[._-]|$)/.test(stem) || /日本語/.test(fileName)) return "日本語";
  if (/(?:[._-]|^)(?:ko[-_]?kr|ko|kr|korean)(?:[._-]|$)/.test(stem)) return "한국어";
  if (/(?:[._-]|^)(?:fr|french)(?:[._-]|$)/.test(stem)) return "FR";
  if (/(?:[._-]|^)(?:de|german)(?:[._-]|$)/.test(stem)) return "DE";
  if (/(?:[._-]|^)(?:es|spanish)(?:[._-]|$)/.test(stem)) return "ES";
  if (/(?:[._-]|^)(?:ru|russian)(?:[._-]|$)/.test(stem)) return "RU";
  if (/(?:[._-]|^)(?:pt(?:[-_]?br)?)(?:[._-]|$)/.test(stem)) return "PT";
  return undefined;
}

export function sortReadmePaths(paths: readonly string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const raw of paths) {
    const cleaned = raw.replace(/^\/+/, "").trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(cleaned);
    }
  }
  const rank = (filePath: string) => {
    const isRoot = !filePath.includes("/");
    const lower = filePath.toLowerCase();
    const lang = detectReadmeLanguageTag(filePath);
    const isZh = lang === "中文" || lang === "繁體中文";
    if (lower === "readme.md") return 0;
    if (isRoot && /^readme\.(markdown|mdx|rst|txt)$/i.test(lower)) return 1;
    if (lower === "readme") return 2;
    if (isRoot && isZh) return 3;
    if (isRoot) return 4;
    if (isZh) return 5;
    return 6;
  };
  return unique.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${parseFloat((bytes / 1024 ** index).toFixed(index === 0 ? 0 : 2))} ${units[index]}`;
}

export function formatDownloadCount(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return "0";
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`;
  return String(Math.floor(count));
}

export function formatPublishedDate(iso: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

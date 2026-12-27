import {
  buildAcceleratedUrl,
  convertGhProxyUrl,
  GH_PROXY_EXAMPLES,
  GH_PROXY_NODES,
  parseGithubRepoTarget,
  type GhProxyMode,
  type GhProxyNodeOutput,
  type GhProxyRepoTarget,
} from "@/lib/gh-proxy";

export type ProxySource = "github" | "docker" | "sourceforge";

export type ProxySourceSelection = "auto" | ProxySource;

export type DockerFormat = "docker" | "podman" | "raw";

export type SourceForgeFormat = "raw" | "wget" | "curl";

export interface ProxyFormatBySource {
  github: GhProxyMode;
  docker: DockerFormat;
  sourceforge: SourceForgeFormat;
}

export const DEFAULT_PROXY_FORMATS: ProxyFormatBySource = {
  github: "raw",
  docker: "docker",
  sourceforge: "raw",
};

export const PROXY_SOURCE_LABELS: Record<ProxySource, string> = {
  github: "GitHub",
  docker: "Docker 镜像",
  sourceforge: "SourceForge",
};

export const PROXY_SOURCE_OPTIONS: readonly { value: ProxySourceSelection; label: string }[] = [
  { value: "auto", label: "自动识别" },
  { value: "github", label: "GitHub" },
  { value: "docker", label: "Docker" },
  { value: "sourceforge", label: "SourceForge" },
];

export const DOCKER_FORMAT_OPTIONS: readonly { value: DockerFormat; label: string }[] = [
  { value: "docker", label: "docker pull" },
  { value: "podman", label: "podman pull" },
  { value: "raw", label: "原始镜像" },
];

export const SOURCEFORGE_FORMAT_OPTIONS: readonly { value: SourceForgeFormat; label: string }[] = [
  { value: "raw", label: "下载直链" },
  { value: "wget", label: "Wget" },
  { value: "curl", label: "cURL" },
];

export interface ProxyExample {
  label: string;
  value: string;
  source?: ProxySourceSelection;
  formatHint?: Partial<ProxyFormatBySource>;
}

const SOURCEFORGE_EXAMPLES: readonly ProxyExample[] = [
  {
    label: "7-Zip",
    value: "https://sourceforge.net/projects/sevenzip/files/7-Zip/24.09/7z2409-x64.exe/download",
    source: "sourceforge",
  },
  {
    label: "Rufus",
    value: "https://sourceforge.net/projects/rufus.mirror/files/v4.4/rufus-4.4.exe/download",
    source: "sourceforge",
  },
  {
    label: "KeePass",
    value: "https://sourceforge.net/projects/keepass/files/KeePass%202.x/2.56/KeePass-2.56-Setup.exe/download",
    source: "sourceforge",
  },
  {
    label: "MinGW-w64",
    value:
      "https://sourceforge.net/projects/mingw-w64/files/Toolchains%20targetting%20Win32/Personal%20Builds/mingw-builds/installer/mingw-w64-install.exe/download",
    source: "sourceforge",
  },
];

const DOCKER_EXAMPLES: readonly ProxyExample[] = [
  { label: "nginx:latest", value: "nginx:latest", source: "docker" },
  { label: "node:20-alpine", value: "node:20-alpine", source: "docker" },
  { label: "redis:alpine", value: "redis:alpine", source: "docker" },
  { label: "ubuntu:22.04", value: "ubuntu:22.04", source: "docker" },
  { label: "ghcr.io 镜像", value: "ghcr.io/open-webui/open-webui:main", source: "docker" },
  { label: "cleverest/crproxy", value: "cleverest/crproxy", source: "docker" },
];

export const PROXY_EXAMPLES_BY_SOURCE: Record<ProxySourceSelection, readonly ProxyExample[]> = {
  auto: [
    {
      label: "GitHub 仓库",
      value: "https://github.com/dyang886/Game-Cheats-Manager",
    },
    {
      label: "Release 资产",
      value: "https://github.com/WJQSERVER-STUDIO/ghproxy/releases/download/4.3.4/ghproxy-linux-amd64.tar.gz",
    },
    {
      label: "nginx:latest",
      value: "nginx:latest",
    },
    {
      label: "ghcr.io 镜像",
      value: "ghcr.io/open-webui/open-webui:main",
    },
    {
      label: "7-Zip (SF)",
      value: "https://sourceforge.net/projects/sevenzip/files/7-Zip/24.09/7z2409-x64.exe/download",
    },
  ],
  github: GH_PROXY_EXAMPLES.map((example) => ({
    label: example.label,
    value: example.url,
    formatHint: { github: example.mode },
  })),
  docker: DOCKER_EXAMPLES,
  sourceforge: SOURCEFORGE_EXAMPLES,
};

export interface ProxyDetection {
  source: ProxySource;
  ambiguous: boolean;
  formatHint?: Partial<ProxyFormatBySource>;
}

export type ProxyConversionResult =
  | { kind: "error"; source: ProxySource; message: string }
  | {
      kind: "github-repo";
      source: "github";
      normalizedUrl: string;
      target: GhProxyRepoTarget;
      ambiguous: boolean;
    }
  | {
      kind: "links";
      source: ProxySource;
      format: string;
      targetLabel: string;
      detail?: string;
      normalizedTarget: string;
      links: GhProxyNodeOutput[];
      openable: boolean;
      ambiguous: boolean;
      dockerImage?: string;
      sourceforgeFilename?: string;
    };

const DOCKER_CLI_FLAGS_WITH_VALUE = new Set([
  "--platform",
  "--os",
  "--arch",
  "--variant",
  "--policy",
  "--authfile",
  "--creds",
  "--cert-dir",
  "--decryption-key",
]);

const DOWNLOAD_CLI_FLAGS_WITH_VALUE = new Set([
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

const KNOWN_DOCKER_REGISTRIES =
  /^(?:docker\.io|ghcr\.io|gcr\.io|quay\.io|registry\.k8s\.io|k8s\.gcr\.io|mcr\.microsoft\.com|public\.ecr\.aws|nvcr\.io|lscr\.io|registry\.gitlab\.com)\//i;

const GITHUB_HOST_PATTERN =
  /(?:^https?:\/\/)?(?:(?:www\.|api\.|codeload\.|gist\.|raw\.|central\.)?github\.com|(?:raw|gist|patch-diff|release-assets|objects|desktop|user-images|private-user-images|media|camo|avatars)\.githubusercontent\.com|(?:github|opengraph)\.githubassets\.com|github-(?:production-[a-z0-9-]+|cloud)\.s3\.amazonaws\.com|nightly\.link|productionresultssa\d+\.blob\.core\.windows\.net|(?:www\.)?gh\.io)(?:\/|$)/i;

const SOURCEFORGE_HOST_PATTERN = /(?:^|\.)(?:sourceforge\.net|sf\.net)$/i;

function stripCommandPrefix(input: string, prefixPattern: RegExp, flagsWithValue: Set<string>): string {
  const match = input.match(prefixPattern);
  if (!match) return input;
  const remainder = input.slice(match[0].length).trim();
  const tokens = remainder.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === "--") {
      return tokens[i + 1] ?? "";
    }
    if (flagsWithValue.has(token)) {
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

function extractFormatHint(trimmed: string): Partial<ProxyFormatBySource> | undefined {
  if (/^docker\s+pull\s+/i.test(trimmed)) return { docker: "docker" };
  if (/^podman\s+pull\s+/i.test(trimmed)) return { docker: "podman" };
  if (
    /^git\s+clone\s+/i.test(trimmed) ||
    /^git@github\.com:/i.test(trimmed) ||
    /^ssh:\/\/git@github\.com\//i.test(trimmed)
  ) {
    return { github: "git" };
  }
  if (/^wget\s+/i.test(trimmed)) return { github: "wget", sourceforge: "wget" };
  if (/^curl\s+/i.test(trimmed)) return { github: "curl", sourceforge: "curl" };
  return undefined;
}

function stripOuterQuotes(value: string): string {
  return value.replace(/^["']|["']$/g, "").trim();
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function quoteShellArg(value: string): string {
  if (/^[A-Za-z0-9._-]+$/.test(value)) return value;
  return `"${value.replace(/(["\\$`])/g, "\\$1")}"`;
}

export function normalizeDockerImage(rawInput: string): string {
  let value = rawInput.trim();
  if (!value) return "";
  value = stripCommandPrefix(value, /^(?:docker\s+pull|podman\s+pull|pull)\s+/i, DOCKER_CLI_FLAGS_WITH_VALUE).trim();
  value = stripOuterQuotes(value);
  if (!value) return "";

  let previous = "";
  while (value !== previous) {
    previous = value;
    value = value.replace(/^(?:https?:\/+)?(?:[a-zA-Z0-9-]+\.)?gh-proxy\.(?:com|org)\/+docker\/+/i, "");
  }
  return value.trim();
}

export function convertDockerImage(
  rawInput: string,
  format: DockerFormat,
):
  | { kind: "error"; source: "docker"; message: string }
  | {
      kind: "links";
      source: "docker";
      format: DockerFormat;
      targetLabel: string;
      normalizedTarget: string;
      links: GhProxyNodeOutput[];
      openable: false;
      ambiguous: false;
      dockerImage: string;
    } {
  const image = normalizeDockerImage(rawInput);
  if (!image) {
    return { kind: "error", source: "docker", message: "请输入有效的 Docker 镜像名称" };
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(image)) {
    return {
      kind: "error",
      source: "docker",
      message: "Docker 镜像地址无需包含协议前缀（例如 nginx:latest 或 ghcr.io/org/app:tag）",
    };
  }
  if (
    /\s/.test(image) ||
    hasControlChars(image) ||
    image.includes("..") ||
    !/^[A-Za-z0-9][A-Za-z0-9._/@:-]*$/.test(image)
  ) {
    return { kind: "error", source: "docker", message: "Docker 镜像名称格式无效，请检查空格或非法字符" };
  }

  const links: GhProxyNodeOutput[] = GH_PROXY_NODES.map((node) => {
    const mirrorRef = `${node.domain}/docker/${image}`;
    const command =
      format === "docker" ? `docker pull ${mirrorRef}` : format === "podman" ? `podman pull ${mirrorRef}` : mirrorRef;
    return { node, url: `https://${mirrorRef}`, command };
  });

  return {
    kind: "links",
    source: "docker",
    format,
    targetLabel: image,
    normalizedTarget: image,
    links,
    openable: false,
    ambiguous: false,
    dockerImage: image,
  };
}

export function buildDockerConfigSnippets(domain: string, image: string) {
  const normalized = normalizeDockerImage(image);
  const mirrorImage = `${domain}/docker/${normalized}`;
  return {
    mirrorImage,
    dockerfile: `# 基础镜像替换为加速源\nFROM ${mirrorImage}`,
    compose: `services:\n  app:\n    image: ${mirrorImage}`,
    kubernetes: `spec:\n  containers:\n    - name: app\n      image: ${mirrorImage}`,
  };
}

export function extractSourceForgeFilename(rawUrl: string): string {
  try {
    const normalized = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
    const segments = new URL(normalized).pathname.replace(/\/+$/, "").split("/").filter(Boolean);
    if (segments.length === 0) return "file";
    const picked =
      segments.length > 1 && segments[segments.length - 1].toLowerCase() === "download"
        ? segments[segments.length - 2]
        : segments[segments.length - 1];
    try {
      return decodeURIComponent(picked || "file");
    } catch {
      return picked || "file";
    }
  } catch {
    return "file";
  }
}

export function normalizeSourceForgeInput(rawInput: string): string {
  let value = rawInput.trim();
  if (!value) return "";
  value = stripCommandPrefix(value, /^(?:wget|curl)\s+/i, DOWNLOAD_CLI_FLAGS_WITH_VALUE).trim();
  value = stripOuterQuotes(value);
  if (!value) return "";

  let previous = "";
  while (value !== previous) {
    previous = value;
    value = value.replace(/^(?:https?:\/+)?(?:[a-zA-Z0-9-]+\.)?gh-proxy\.(?:com|org)\/+sourceforge\/+/i, "");
  }
  if (!value) return "";

  if (/^https?:/i.test(value)) {
    value = value.replace(/^(https?):\/+/i, (_, proto: string) => `${proto.toLowerCase()}://`);
  } else {
    value = `https://${value.replace(/^\/+/, "")}`;
  }

  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    if (!SOURCEFORGE_HOST_PATTERN.test(parsed.hostname)) return "";
    return parsed.href;
  } catch {
    return "";
  }
}

export function convertSourceForgeUrl(
  rawInput: string,
  format: SourceForgeFormat,
):
  | { kind: "error"; source: "sourceforge"; message: string }
  | {
      kind: "links";
      source: "sourceforge";
      format: SourceForgeFormat;
      targetLabel: string;
      detail: string;
      normalizedTarget: string;
      links: GhProxyNodeOutput[];
      openable: boolean;
      ambiguous: false;
      sourceforgeFilename: string;
    } {
  if (!rawInput.trim()) {
    return { kind: "error", source: "sourceforge", message: "请输入 SourceForge 下载链接" };
  }
  const normalizedUrl = normalizeSourceForgeInput(rawInput);
  if (!normalizedUrl) {
    return {
      kind: "error",
      source: "sourceforge",
      message: "请输入有效的 SourceForge 下载链接（sourceforge.net / sf.net）",
    };
  }

  const filename = extractSourceForgeFilename(normalizedUrl);
  const safeFilename = quoteShellArg(filename);
  const links: GhProxyNodeOutput[] = GH_PROXY_NODES.map((node) => {
    const url = buildAcceleratedUrl(node.domain, `sourceforge/${normalizedUrl}`);
    const command =
      format === "wget"
        ? `wget -O ${safeFilename} "${url}"`
        : format === "curl"
          ? `curl -L -o ${safeFilename} "${url}"`
          : url;
    return { node, url, command };
  });

  return {
    kind: "links",
    source: "sourceforge",
    format,
    targetLabel: filename,
    detail: `已提取文件名 ${filename}（用于 Wget / cURL 保存名）`,
    normalizedTarget: normalizedUrl,
    links,
    openable: format === "raw",
    ambiguous: false,
    sourceforgeFilename: filename,
  };
}

export function detectProxySource(rawInput: string, selection: ProxySourceSelection = "auto"): ProxyDetection {
  const trimmed = rawInput.trim();
  const formatHint = trimmed ? extractFormatHint(trimmed) : undefined;
  if (selection !== "auto") {
    return { source: selection, ambiguous: false, formatHint };
  }
  if (!trimmed) {
    return { source: "github", ambiguous: false };
  }

  // 1. Explicit Docker CLI or already-proxied /docker/ prefix.
  if (
    /^(?:docker|podman)\s+pull\s+/i.test(trimmed) ||
    /^(?:https?:\/+)?(?:[a-zA-Z0-9-]+\.)?gh-proxy\.(?:com|org)\/+docker\/+/i.test(trimmed)
  ) {
    return { source: "docker", ambiguous: false, formatHint };
  }

  // 2. Explicit SourceForge URL or already-proxied /sourceforge/ prefix.
  const commandStripped = stripOuterQuotes(
    stripCommandPrefix(trimmed, /^(?:wget|curl)\s+/i, DOWNLOAD_CLI_FLAGS_WITH_VALUE).trim(),
  );
  if (
    /^(?:https?:\/+)?(?:[a-zA-Z0-9-]+\.)?gh-proxy\.(?:com|org)\/+sourceforge\/+/i.test(commandStripped) ||
    /^(?:https?:\/\/)?(?:[a-zA-Z0-9-]+\.)?(?:sourceforge\.net|sf\.net)(?:\/|$)/i.test(commandStripped)
  ) {
    return { source: "sourceforge", ambiguous: false, formatHint };
  }

  // 3. Explicit GitHub URL, SSH, git clone, or already-proxied gh-proxy prefix.
  const gitStripped = stripOuterQuotes(
    stripCommandPrefix(trimmed, /^(?:git\s+clone|wget|curl)\s+/i, DOWNLOAD_CLI_FLAGS_WITH_VALUE).trim(),
  );
  if (
    /^git\s+clone\s+/i.test(trimmed) ||
    /^git@github\.com:/i.test(gitStripped) ||
    /^ssh:\/\/git@github\.com\//i.test(gitStripped) ||
    /^(?:https?:\/+)?(?:[a-zA-Z0-9-]+\.)?gh-proxy\.(?:com|org)\/+/i.test(gitStripped) ||
    GITHUB_HOST_PATTERN.test(gitStripped)
  ) {
    return { source: "github", ambiguous: false, formatHint };
  }

  // Check multi-segment GitHub shorthand such as owner/repo/releases...
  if (gitStripped.includes("/") && !gitStripped.includes(":") && !gitStripped.includes("@")) {
    const first = gitStripped.split("/")[0] ?? "";
    const segments = gitStripped.split("/").filter(Boolean);
    if (segments.length >= 3 && !first.includes(".")) {
      return { source: "github", ambiguous: false, formatHint };
    }
  }

  // 4. Unambiguous Docker image references.
  const candidate = stripOuterQuotes(trimmed);
  if (!/^https?:\/\//i.test(candidate) && !/\s/.test(candidate)) {
    if (
      KNOWN_DOCKER_REGISTRIES.test(candidate) ||
      /@sha256:[0-9a-fA-F]{16,}$/.test(candidate) ||
      /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*:[A-Za-z0-9._-]+$/.test(candidate) ||
      /^[a-z0-9]+(?:[_-][a-z0-9]+)*$/.test(candidate)
    ) {
      return { source: "docker", ambiguous: false, formatHint };
    }

    // 5. Ambiguous bare owner/name (valid as both GitHub repo and Docker Hub image).
    if (/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(candidate)) {
      const owner = candidate.split("/")[0] ?? "";
      if (!owner.includes(".") && parseGithubRepoTarget(`https://github.com/${candidate}`)) {
        return { source: "github", ambiguous: true, formatHint };
      }
    }
  }

  return { source: "github", ambiguous: false, formatHint };
}

export function convertUniversalProxy(
  rawInput: string,
  selection: ProxySourceSelection,
  formats: ProxyFormatBySource,
): ProxyConversionResult {
  const trimmed = rawInput.trim();
  const detection = detectProxySource(trimmed, selection);
  if (!trimmed) {
    return {
      kind: "error",
      source: detection.source,
      message: "请输入 GitHub、Docker 镜像或 SourceForge 链接",
    };
  }

  if (detection.source === "docker") {
    return convertDockerImage(trimmed, formats.docker);
  }

  if (detection.source === "sourceforge") {
    return convertSourceForgeUrl(trimmed, formats.sourceforge);
  }

  const ghResult = convertGhProxyUrl(trimmed, formats.github);
  if (ghResult.kind === "error") {
    return { kind: "error", source: "github", message: ghResult.message };
  }
  if (ghResult.kind === "repo") {
    return {
      kind: "github-repo",
      source: "github",
      normalizedUrl: ghResult.normalizedUrl,
      target: ghResult.target,
      ambiguous: detection.ambiguous,
    };
  }

  return {
    kind: "links",
    source: "github",
    format: ghResult.mode,
    targetLabel: ghResult.targetUrl,
    normalizedTarget: ghResult.targetUrl,
    links: ghResult.links,
    openable: ghResult.mode === "raw",
    ambiguous: detection.ambiguous,
  };
}

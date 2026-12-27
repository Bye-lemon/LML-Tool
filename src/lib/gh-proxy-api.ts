import type {
  GhProxyReadmeInspection,
  GhProxyRelease,
  GhProxyReleaseAsset,
  GhProxyRepoInspection,
} from "@/lib/generated/specta-bindings";
import {
  buildAcceleratedRawUrl,
  encodeFilePath,
  isReadmeFileName,
  sortBranches,
  sortReadmePaths,
  type GhProxyRepoTarget,
} from "@/lib/gh-proxy";
import { openUrl } from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools-constants";
import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta } from "@/lib/command-error";

const GITHUB_API_PROXY_PREFIX = "https://gh-proxy.org/https://api.github.com";
const MAX_RETRIES = 3;
const README_PREVIEW_MAX_BYTES = 256 * 1024;

const GITHUB_API_TIMEOUT_MS = 15_000;

function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function isRateLimited(status: number, headers: Headers | undefined, data: unknown): boolean {
  if (status === 429) return true;
  if (status === 403 && headers) {
    if (headers.get("x-ratelimit-remaining") === "0" || headers.has("retry-after")) return true;
  }
  if (data && typeof data === "object" && "message" in data && typeof data.message === "string") {
    return data.message.toLowerCase().includes("rate limit");
  }
  return false;
}

function isNotFound(status: number, data: unknown): boolean {
  if (status === 404) return true;
  if (data && typeof data === "object" && "message" in data && data.message === "Not Found") {
    return true;
  }
  return false;
}

function composeRequestSignal(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(GITHUB_API_TIMEOUT_MS);
  if (!signal) return timeout;
  if (typeof AbortSignal.any === "function") return AbortSignal.any([signal, timeout]);
  return signal;
}

async function fetchGithubApiJson(
  apiPath: string,
  signal?: AbortSignal,
): Promise<{ res: Response | null; data: unknown }> {
  const url = `${GITHUB_API_PROXY_PREFIX}${apiPath}`;
  let res: Response | null = null;
  let data: unknown = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    if (attempt > 0) await sleep(300 * attempt, signal);
    try {
      res = await fetch(url, { signal: composeRequestSignal(signal) });
      data = await res.json().catch(() => null);
    } catch {
      return { res: null, data: null };
    }
    if (!isRateLimited(res.status, res.headers, data)) {
      return { res, data };
    }
  }
  return { res, data };
}

function decodeBase64Utf8(content: string): string {
  const cleaned = content.replace(/\s+/g, "");
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder("utf-8").decode(bytes);
}

function truncateUtf8Bytes(input: string, maxBytes: number): { content: string; truncated: boolean } {
  const encoder = new TextEncoder();
  const encoded = encoder.encode(input);
  if (encoded.length <= maxBytes) return { content: input, truncated: false };
  const decoder = new TextDecoder("utf-8", { fatal: false });
  return { content: decoder.decode(encoded.subarray(0, maxBytes)).replace(/\uFFFD+$/, ""), truncated: true };
}

function mapAsset(raw: Record<string, unknown>): GhProxyReleaseAsset {
  return {
    name: typeof raw.name === "string" ? raw.name : "",
    size: typeof raw.size === "number" ? raw.size : 0,
    downloadCount: typeof raw.download_count === "number" ? raw.download_count : 0,
    browserDownloadUrl: typeof raw.browser_download_url === "string" ? raw.browser_download_url : "",
  };
}

function mapRelease(raw: Record<string, unknown>): GhProxyRelease {
  const tagName = typeof raw.tag_name === "string" ? raw.tag_name : "";
  const rawName = typeof raw.name === "string" ? raw.name : "";
  const rawAssets = Array.isArray(raw.assets) ? raw.assets : [];
  return {
    id: typeof raw.id === "number" ? raw.id : 0,
    tagName,
    name: rawName.trim() ? rawName : tagName,
    prerelease: Boolean(raw.prerelease),
    publishedAt: typeof raw.published_at === "string" ? raw.published_at : "",
    body: typeof raw.body === "string" ? raw.body : "",
    assets: rawAssets
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      .map(mapAsset),
  };
}

function parseReleases(data: unknown): GhProxyRelease[] | null {
  if (Array.isArray(data)) {
    return data
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !item.draft))
      .map(mapRelease);
  }
  if (data && typeof data === "object" && "tag_name" in data && typeof data.tag_name === "string") {
    const raw = data as Record<string, unknown>;
    return raw.draft ? [] : [mapRelease(raw)];
  }
  return null;
}

async function inspectGithubRepoBrowser(
  target: GhProxyRepoTarget,
  signal?: AbortSignal,
): Promise<GhProxyRepoInspection> {
  const encOwner = encodeURIComponent(target.owner);
  const encRepo = encodeURIComponent(target.repo);
  const releasesPath = target.tag
    ? `/repos/${encOwner}/${encRepo}/releases/tags/${encodeFilePath(target.tag)}`
    : target.isLatest
      ? `/repos/${encOwner}/${encRepo}/releases/latest`
      : `/repos/${encOwner}/${encRepo}/releases`;

  const [initialReleasesResult, repoResult, branchesResult] = await Promise.all([
    fetchGithubApiJson(releasesPath, signal),
    fetchGithubApiJson(`/repos/${encOwner}/${encRepo}`, signal),
    fetchGithubApiJson(`/repos/${encOwner}/${encRepo}/branches?per_page=100`, signal),
  ]);
  let releasesResult = initialReleasesResult;

  if (target.isLatest && releasesResult.res && isNotFound(releasesResult.res.status, releasesResult.data)) {
    const fallback = await fetchGithubApiJson(`/repos/${encOwner}/${encRepo}/releases`, signal);
    if (fallback.res?.ok && Array.isArray(fallback.data)) {
      releasesResult = fallback;
    }
  }

  const repoData =
    repoResult.res?.ok && repoResult.data && typeof repoResult.data === "object"
      ? (repoResult.data as Record<string, unknown>)
      : null;
  const defaultBranch =
    typeof repoData?.default_branch === "string" && repoData.default_branch.trim()
      ? repoData.default_branch.trim()
      : null;
  const rawBranches =
    branchesResult.res?.ok && Array.isArray(branchesResult.data)
      ? branchesResult.data
          .map((item) =>
            item && typeof item === "object" && "name" in item && typeof item.name === "string" ? item.name.trim() : "",
          )
          .filter(Boolean)
      : [];
  const branches = sortBranches(rawBranches, defaultBranch);
  const repoExists = Boolean(repoResult.res?.ok || branches.length > 0);

  if (releasesResult.res?.ok) {
    const parsed = parseReleases(releasesResult.data);
    if (parsed) {
      return {
        owner: target.owner,
        repo: target.repo,
        repoExists,
        defaultBranch,
        branches,
        releases: parsed,
        releasesLoaded: true,
        errorKind: null,
        errorMessage: null,
      };
    }
  }

  let errorKind = "network";
  let errorMessage = "无法连接加速节点解析仓库信息";
  if (releasesResult.res && isNotFound(releasesResult.res.status, releasesResult.data)) {
    errorKind = "not_found";
    errorMessage =
      target.tag || target.isLatest
        ? "未找到该 Tag 对应的 Release 版本或仓库不存在（404）"
        : "该 GitHub 仓库不存在或为私有仓库（404）";
  } else if (
    releasesResult.res &&
    isRateLimited(releasesResult.res.status, releasesResult.res.headers, releasesResult.data)
  ) {
    errorKind = "rate_limit";
    errorMessage = "加速节点 API 请求受限（403，已自动重试 3 次）";
  }

  return {
    owner: target.owner,
    repo: target.repo,
    repoExists,
    defaultBranch,
    branches,
    releases: [],
    releasesLoaded: false,
    errorKind,
    errorMessage,
  };
}

async function inspectGithubReadmeBrowser(
  params: {
    owner: string;
    repo: string;
    branch?: string | null;
    path?: string | null;
    proxyDomain?: string;
  },
  signal?: AbortSignal,
): Promise<GhProxyReadmeInspection> {
  const encOwner = encodeURIComponent(params.owner);
  const encRepo = encodeURIComponent(params.repo);
  const branch = params.branch?.trim() || null;
  const refQuery = branch ? `?ref=${encodeURIComponent(branch)}` : "";
  const domain = params.proxyDomain || "gh-proxy.org";

  const discovered: string[] = [];
  let inlineFallback: { path: string; content: string } | null = null;

  const contents = await fetchGithubApiJson(`/repos/${encOwner}/${encRepo}/contents${refQuery}`, signal);
  if (contents.res?.ok && Array.isArray(contents.data)) {
    for (const item of contents.data) {
      if (
        item &&
        typeof item === "object" &&
        "type" in item &&
        item.type === "file" &&
        "name" in item &&
        typeof item.name === "string" &&
        "path" in item &&
        typeof item.path === "string" &&
        isReadmeFileName(item.name)
      ) {
        discovered.push(item.path);
      }
    }
  }

  if (discovered.length === 0) {
    const readme = await fetchGithubApiJson(`/repos/${encOwner}/${encRepo}/readme${refQuery}`, signal);
    if (readme.res?.ok && readme.data && typeof readme.data === "object") {
      const data = readme.data as Record<string, unknown>;
      if (typeof data.path === "string") {
        discovered.push(data.path);
        if (typeof data.content === "string") {
          try {
            inlineFallback = { path: data.path, content: decodeBase64Utf8(data.content) };
          } catch {
            inlineFallback = null;
          }
        }
      }
    }
  }

  const requestedPath = params.path?.trim() || null;
  if (requestedPath && !discovered.some((item) => item.toLowerCase() === requestedPath.toLowerCase())) {
    discovered.push(requestedPath);
  }
  const files = sortReadmePaths(discovered);
  const selectedPath = requestedPath ?? files[0] ?? null;
  if (!selectedPath) {
    return { files, selectedPath: null, content: "", truncated: false };
  }

  const rawUrl = buildAcceleratedRawUrl(params.owner, params.repo, branch, selectedPath, domain);
  let text: string | null = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    if (attempt > 0) await sleep(300 * attempt, signal);
    try {
      const response = await fetch(rawUrl, { signal: composeRequestSignal(signal) });
      if (response.ok) {
        text = await response.text();
        break;
      }
      if (!isRateLimited(response.status, response.headers, null)) break;
    } catch {
      break;
    }
  }

  if (text === null && inlineFallback && inlineFallback.path.toLowerCase() === selectedPath.toLowerCase()) {
    text = inlineFallback.content;
  }

  if (text === null) {
    const contentApi = await fetchGithubApiJson(
      `/repos/${encOwner}/${encRepo}/contents/${encodeFilePath(selectedPath)}${refQuery}`,
      signal,
    );
    if (contentApi.res?.ok && contentApi.data && typeof contentApi.data === "object") {
      const data = contentApi.data as Record<string, unknown>;
      if (typeof data.content === "string") {
        text = decodeBase64Utf8(data.content);
      }
    }
  }

  if (text === null) {
    throw new Error("加载 README 文档失败，请稍后重试");
  }

  const { content, truncated } = truncateUtf8Bytes(text, README_PREVIEW_MAX_BYTES);
  return { files, selectedPath, content, truncated };
}

export async function inspectGithubRepo(
  target: GhProxyRepoTarget,
  options?: { signal?: AbortSignal },
): Promise<GhProxyRepoInspection> {
  if (isTauriRuntime()) {
    return wrapSpecta(
      spectaCommands.inspectGithubRepo(target.owner, target.repo, target.tag ?? null, Boolean(target.isLatest)),
    );
  }
  return inspectGithubRepoBrowser(target, options?.signal);
}

export async function inspectGithubReadme(
  params: {
    owner: string;
    repo: string;
    branch?: string | null;
    path?: string | null;
    proxyDomain?: string;
  },
  options?: { signal?: AbortSignal },
): Promise<GhProxyReadmeInspection> {
  if (isTauriRuntime()) {
    return wrapSpecta(
      spectaCommands.inspectGithubReadme(
        params.owner,
        params.repo,
        params.branch ?? null,
        params.path ?? null,
        params.proxyDomain ?? null,
      ),
    );
  }
  return inspectGithubReadmeBrowser(params, options?.signal);
}

export async function openAcceleratedUrl(url: string): Promise<void> {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("仅支持打开 HTTP 或 HTTPS 链接");
  }
  if (isTauriRuntime()) {
    await openUrl(parsed.href);
    return;
  }
  window.open(parsed.href, "_blank", "noopener,noreferrer");
}

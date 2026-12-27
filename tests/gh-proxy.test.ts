import { describe, expect, it } from "vitest";
import {
  buildBranchArchiveLinks,
  buildBranchGitCloneCommand,
  convertGhProxyUrl,
  detectInputModeHint,
  detectReadmeLanguageTag,
  formatByteSize,
  formatDownloadCount,
  GH_PROXY_NODES,
  isReadmeFileName,
  isSupportedAccelerationUrl,
  normalizeGhProxyInput,
  parseGithubRepoTarget,
  sortBranches,
  sortReadmePaths,
} from "@/lib/gh-proxy";

describe("gh-proxy URL normalization and conversion", () => {
  it("normalizes commands, quotes, SSH URLs, shorthand repos, and existing gh-proxy prefixes", () => {
    expect(normalizeGhProxyInput("git clone -b main --depth 1 https://github.com/owner/repo.git")).toBe(
      "https://github.com/owner/repo.git",
    );
    expect(normalizeGhProxyInput('wget -O out.zip "https://github.com/owner/repo/archive/refs/heads/main.zip"')).toBe(
      "https://github.com/owner/repo/archive/refs/heads/main.zip",
    );
    expect(
      normalizeGhProxyInput("curl -LO https://gh-proxy.com/https://raw.githubusercontent.com/a/b/main/file.toml"),
    ).toBe("https://raw.githubusercontent.com/a/b/main/file.toml");
    expect(normalizeGhProxyInput("https://v4.gh-proxy.org/https://github.com/owner/repo/releases/latest")).toBe(
      "https://github.com/owner/repo/releases/latest",
    );
    expect(normalizeGhProxyInput("git@github.com:owner/repo.git")).toBe("https://github.com/owner/repo.git");
    expect(normalizeGhProxyInput("ssh://git@github.com/owner/repo")).toBe("https://github.com/owner/repo.git");
    expect(normalizeGhProxyInput("owner/repo")).toBe("https://github.com/owner/repo");
    expect(normalizeGhProxyInput("www.github.com/owner/repo")).toBe("https://github.com/owner/repo");
  });

  it("detects git clone mode hints", () => {
    expect(detectInputModeHint("git clone https://github.com/owner/repo.git")).toBe("git");
    expect(detectInputModeHint("git@github.com:owner/repo.git")).toBe("git");
    expect(detectInputModeHint("ssh://git@github.com/owner/repo.git")).toBe("git");
    expect(detectInputModeHint("https://github.com/owner/repo")).toBeNull();
  });

  it("recognizes supported GitHub acceleration URL patterns", () => {
    for (const url of [
      "https://api.github.com/repos/a/b",
      "https://gist.githubusercontent.com/a/b/raw/c.txt",
      "https://codeload.github.com/a/b/zip/refs/heads/main",
      "https://github.com/a/b/commit/123456.patch",
      "https://patch-diff.githubusercontent.com/raw/a/b/pull/1.diff",
      "https://github.com/a/b/releases.atom",
      "https://github.com/a/b/actions/runs/123/artifacts/456",
      "https://github.com/a/b/releases/download/v1.0/app.zip",
      "https://github.com/user-attachments/assets/abc-123",
      "https://github.com/a/b/info/refs?service=git-upload-pack",
      "https://raw.githubusercontent.com/a/b/main/README.md",
      "https://github.githubassets.com/assets/app.js",
      "https://release-assets.githubusercontent.com/asset.bin",
      "https://nightly.link/a/b/workflows/ci/main/artifact.zip",
      "https://productionresultssa0.blob.core.windows.net/actions-results/item.zip",
      "https://avatars.githubusercontent.com/u/1?v=4",
      "https://central.github.com/deployments/123",
      "https://gh.io/copilot",
    ]) {
      expect(isSupportedAccelerationUrl(url), url).toBe(true);
    }
    expect(isSupportedAccelerationUrl("https://example.com/file.zip")).toBe(false);
    expect(isSupportedAccelerationUrl("javascript:alert(1)")).toBe(false);
  });

  it("parses repository targets and ignores reserved paths", () => {
    expect(parseGithubRepoTarget("https://github.com/owner/repo")).toEqual({ owner: "owner", repo: "repo" });
    expect(parseGithubRepoTarget("https://github.com/owner/repo/releases")).toEqual({ owner: "owner", repo: "repo" });
    expect(parseGithubRepoTarget("https://github.com/owner/repo/releases/latest")).toEqual({
      owner: "owner",
      repo: "repo",
      isLatest: true,
    });
    expect(parseGithubRepoTarget("https://github.com/owner/repo/releases/tag/v1.0%20beta")).toEqual({
      owner: "owner",
      repo: "repo",
      tag: "v1.0 beta",
    });
    expect(parseGithubRepoTarget("https://github.com/features/actions")).toBeNull();
    expect(parseGithubRepoTarget("https://github.com/owner/repo/blob/main/README.md")).toBeNull();
  });

  it("converts direct links across all four modes and four nodes", () => {
    const fileUrl = "https://raw.githubusercontent.com/WJQSERVER-STUDIO/ghproxy/main/config/config.toml";
    const raw = convertGhProxyUrl(fileUrl, "raw");
    expect(raw.kind).toBe("links");
    if (raw.kind === "links") {
      expect(raw.links).toHaveLength(GH_PROXY_NODES.length);
      expect(raw.links.map((item) => item.node.domain)).toEqual([
        "gh-proxy.org",
        "v4.gh-proxy.org",
        "v6.gh-proxy.org",
        "cdn.gh-proxy.org",
      ]);
      expect(raw.links[0].command).toBe(`https://gh-proxy.org/${fileUrl}`);
      expect(raw.links[1].node.recommended).toBe(true);
    }

    const wget = convertGhProxyUrl(fileUrl, "wget");
    expect(wget.kind).toBe("links");
    if (wget.kind === "links") {
      expect(wget.links[0].command).toBe(`wget "https://gh-proxy.org/${fileUrl}"`);
    }

    const curl = convertGhProxyUrl(fileUrl, "curl");
    expect(curl.kind).toBe("links");
    if (curl.kind === "links") {
      expect(curl.links[0].command).toBe(`curl -LO "https://gh-proxy.org/${fileUrl}"`);
    }

    const git = convertGhProxyUrl("owner/repo", "git");
    expect(git.kind).toBe("links");
    if (git.kind === "links") {
      expect(git.links[0].command).toBe("git clone https://gh-proxy.org/https://github.com/owner/repo.git");
    }

    const repo = convertGhProxyUrl("owner/repo", "raw");
    expect(repo).toEqual({
      kind: "repo",
      normalizedUrl: "https://github.com/owner/repo",
      target: { owner: "owner", repo: "repo" },
    });
  });

  it("reports validation errors for empty, unsupported, and non-GitHub git clone inputs", () => {
    expect(convertGhProxyUrl("   ", "raw")).toEqual({ kind: "error", message: "请输入 GitHub 相关链接" });
    expect(convertGhProxyUrl("https://example.com/archive.zip", "raw").kind).toBe("error");
    expect(convertGhProxyUrl("https://gitlab.com/owner/repo.git", "git")).toEqual({
      kind: "error",
      message: "Git Clone 仅支持 github.com 的仓库链接",
    });
    expect(convertGhProxyUrl("https://github.com/features", "git")).toEqual({
      kind: "error",
      message: "Git Clone 需要有效的仓库链接（例如 owner/repo）",
    });
  });

  it("builds branch archive URLs, clone commands, README metadata, and formatters", () => {
    const archive = buildBranchArchiveLinks("owner", "repo", "feat/demo");
    expect(archive.zipName).toBe("repo-feat-demo.zip");
    expect(archive.zipUrl).toBe("https://github.com/owner/repo/archive/refs/heads/feat/demo.zip");
    expect(archive.tarUrl).toBe("https://github.com/owner/repo/archive/refs/heads/feat/demo.tar.gz");

    expect(buildBranchGitCloneCommand("v4.gh-proxy.org", "owner", "repo", "main", "main")).toBe(
      "git clone https://v4.gh-proxy.org/https://github.com/owner/repo.git",
    );
    expect(buildBranchGitCloneCommand("v4.gh-proxy.org", "owner", "repo", "feat/demo", "main")).toBe(
      "git clone -b feat/demo https://v4.gh-proxy.org/https://github.com/owner/repo.git",
    );
    expect(buildBranchGitCloneCommand("v4.gh-proxy.org", "owner", "repo", "my branch", "main")).toBe(
      'git clone -b "my branch" https://v4.gh-proxy.org/https://github.com/owner/repo.git',
    );

    expect(sortBranches(["zebra", "dev", "main", "release"], "release")).toEqual(["release", "main", "dev", "zebra"]);
    expect(isReadmeFileName("README.zh-CN.md")).toBe(true);
    expect(isReadmeFileName("README.png")).toBe(false);
    expect(detectReadmeLanguageTag("README.zh-CN.md")).toBe("中文");
    expect(detectReadmeLanguageTag("README.zh-TW.md")).toBe("繁體中文");
    expect(detectReadmeLanguageTag("README.en.md")).toBe("EN");
    expect(sortReadmePaths(["docs/README.md", "README.en.md", "README.zh-CN.md", "README.md"])).toEqual([
      "README.md",
      "README.zh-CN.md",
      "README.en.md",
      "docs/README.md",
    ]);
    expect(formatByteSize(0)).toBe("0 B");
    expect(formatByteSize(2048)).toBe("2 KB");
    expect(formatDownloadCount(950)).toBe("950");
    expect(formatDownloadCount(1500)).toBe("1.5K");
    expect(formatDownloadCount(2_300_000)).toBe("2.3M");
  });
});

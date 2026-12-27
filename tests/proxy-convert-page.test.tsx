import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@/components/layout/ConfirmProvider";
import { TooltipProvider } from "@/components/ui/tooltip";
import ProxyConvertPage from "@/pages/ProxyConvertPage";

const apiMocks = vi.hoisted(() => ({
  inspectGithubRepo: vi.fn(),
  inspectGithubReadme: vi.fn(),
  openAcceleratedUrl: vi.fn(),
}));

const feedbackMocks = vi.hoisted(() => ({
  copyTextToClipboard: vi.fn(),
  readTextFromClipboard: vi.fn(),
  notifyOperationError: vi.fn(),
  formatError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}));

const favoriteMocks = vi.hoisted(() => ({
  storeFavorites: vi.fn(),
  storeFavoriteAdd: vi.fn(),
  storeFavoriteCheck: vi.fn(),
  storeFavoriteAck: vi.fn(),
  storeFavoriteRemove: vi.fn(),
  storeQuery: vi.fn(),
  githubFavorites: vi.fn(),
  githubFavoriteAdd: vi.fn(),
  githubFavoriteCheck: vi.fn(),
  githubFavoriteUpdate: vi.fn(),
  githubFavoriteAck: vi.fn(),
  githubFavoriteRemove: vi.fn(),
}));

vi.mock("@/lib/gh-proxy-api", () => apiMocks);
vi.mock("@/lib/feedback", () => feedbackMocks);
vi.mock("@/lib/store-apps", async (original) => ({
  ...(await original<object>()),
  storeFavorites: favoriteMocks.storeFavorites,
  storeFavoriteAdd: favoriteMocks.storeFavoriteAdd,
  storeFavoriteCheck: favoriteMocks.storeFavoriteCheck,
  storeFavoriteAck: favoriteMocks.storeFavoriteAck,
  storeFavoriteRemove: favoriteMocks.storeFavoriteRemove,
  storeQuery: favoriteMocks.storeQuery,
}));
vi.mock("@/lib/github-favorites", async (original) => ({
  ...(await original<object>()),
  githubFavorites: favoriteMocks.githubFavorites,
  githubFavoriteAdd: favoriteMocks.githubFavoriteAdd,
  githubFavoriteCheck: favoriteMocks.githubFavoriteCheck,
  githubFavoriteUpdate: favoriteMocks.githubFavoriteUpdate,
  githubFavoriteAck: favoriteMocks.githubFavoriteAck,
  githubFavoriteRemove: favoriteMocks.githubFavoriteRemove,
}));

const sampleRepoResponse = {
  owner: "acme",
  repo: "demo",
  repoExists: true,
  defaultBranch: "main",
  branches: ["main", "dev"],
  releasesLoaded: true,
  errorKind: null,
  errorMessage: null,
  releases: [
    {
      id: 1,
      tagName: "v1.2.0",
      name: "Demo v1.2",
      prerelease: false,
      publishedAt: "2026-06-01T10:00:00Z",
      body: "Initial **release** notes\n\n- Added feature",
      assets: [
        {
          name: "demo.zip",
          size: 2048,
          downloadCount: 120,
          browserDownloadUrl: "https://github.com/acme/demo/releases/download/v1.2.0/demo.zip",
        },
      ],
    },
  ],
};

function mount(initialEntry = "/proxy-convert") {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <TooltipProvider>
          <ConfirmProvider>
            <ProxyConvertPage />
          </ConfirmProvider>
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  HTMLElement.prototype.hasPointerCapture ??= () => false;
  HTMLElement.prototype.setPointerCapture ??= () => {};
  HTMLElement.prototype.releasePointerCapture ??= () => {};
  HTMLElement.prototype.scrollIntoView ??= () => {};
  apiMocks.inspectGithubRepo.mockResolvedValue(sampleRepoResponse);
  apiMocks.inspectGithubReadme.mockResolvedValue({
    files: ["README.md", "README.zh-CN.md"],
    selectedPath: "README.md",
    content: [
      "# Acme Demo",
      "",
      "![Preview](./assets/preview.png)",
      "",
      "Read [中文文档](./README.zh-CN.md) or visit [Homepage](https://example.com).",
      "",
      "```mermaid",
      "flowchart LR",
      "  A[Input] --> B[Proxy]",
      "```",
    ].join("\n"),
    truncated: false,
  });
  apiMocks.openAcceleratedUrl.mockResolvedValue(undefined);
  feedbackMocks.copyTextToClipboard.mockResolvedValue(true);
  feedbackMocks.readTextFromClipboard.mockResolvedValue(null);
  favoriteMocks.storeFavorites.mockResolvedValue([]);
  favoriteMocks.githubFavorites.mockResolvedValue([]);
});

afterEach(cleanup);

describe("ProxyConvertPage universal converter", () => {
  it("converts Docker images, switches output formats, and renders live config snippets", async () => {
    const user = userEvent.setup();
    mount();

    const input = screen.getByRole("textbox", { name: "加速转换输入" });
    await user.type(input, "docker pull nginx:latest");
    await user.click(screen.getByRole("button", { name: "转换" }));

    expect(screen.getByRole("heading", { name: "Docker 镜像加速结果" })).toBeInTheDocument();
    expect(screen.getByText("docker pull gh-proxy.org/docker/nginx:latest")).toBeInTheDocument();
    expect(screen.getByText("docker pull v4.gh-proxy.org/docker/nginx:latest")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "打开" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "一键复制推荐节点" }));
    expect(feedbackMocks.copyTextToClipboard).toHaveBeenCalledWith("docker pull v4.gh-proxy.org/docker/nginx:latest");

    await user.click(screen.getByRole("radio", { name: "podman pull" }));
    expect(screen.getByText("podman pull gh-proxy.org/docker/nginx:latest")).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "原始镜像" }));
    expect(screen.getByText("gh-proxy.org/docker/nginx:latest")).toBeInTheDocument();

    // Live Docker config snippets
    expect(screen.getByText(/FROM v4\.gh-proxy\.org\/docker\/nginx:latest/)).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Docker Compose" }));
    expect(screen.getByText(/image: v4\.gh-proxy\.org\/docker\/nginx:latest/)).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Kubernetes" }));
    expect(screen.getByText(/name: app/)).toBeInTheDocument();

    await user.click(screen.getByRole("combobox", { name: "选择配置片段加速节点" }));
    await user.click(screen.getByRole("option", { name: /cdn\.gh-proxy\.org/ }));
    expect(screen.getByText(/image: cdn\.gh-proxy\.org\/docker\/nginx:latest/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "复制配置片段" }));
    expect(feedbackMocks.copyTextToClipboard).toHaveBeenCalledWith(
      expect.stringContaining("image: cdn.gh-proxy.org/docker/nginx:latest"),
    );
  });

  it("converts SourceForge URLs with filename extraction and raw/wget/curl switching", async () => {
    const user = userEvent.setup();
    const sfUrl = "https://sourceforge.net/projects/sevenzip/files/7-Zip/24.09/7z2409-x64.exe/download";
    mount();

    await user.click(screen.getByRole("button", { name: "7-Zip (SF)" }));
    expect(screen.getByRole("heading", { name: "SourceForge 加速结果" })).toBeInTheDocument();
    expect(screen.getByText(/已提取文件名 7z2409-x64\.exe/)).toBeInTheDocument();
    expect(screen.getByText(`https://gh-proxy.org/sourceforge/${sfUrl}`)).toBeInTheDocument();

    const openButtons = screen.getAllByRole("button", { name: "打开" });
    await user.click(openButtons[1]);
    expect(apiMocks.openAcceleratedUrl).toHaveBeenCalledWith(`https://v4.gh-proxy.org/sourceforge/${sfUrl}`);

    await user.click(screen.getByRole("radio", { name: "Wget" }));
    expect(screen.getByText(`wget -O 7z2409-x64.exe "https://gh-proxy.org/sourceforge/${sfUrl}"`)).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "cURL" }));
    expect(
      screen.getByText(`curl -L -o 7z2409-x64.exe "https://gh-proxy.org/sourceforge/${sfUrl}"`),
    ).toBeInTheDocument();
  });

  it("shows ambiguity helper for bare owner/name and switches to Docker on click", async () => {
    const user = userEvent.setup();
    mount();

    await user.type(screen.getByRole("textbox", { name: "加速转换输入" }), "cleverest/crproxy");
    await user.click(screen.getByRole("button", { name: "转换" }));

    expect(await screen.findByText(/当前默认按/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "改按 Docker 镜像转换" }));

    expect(screen.getByRole("heading", { name: "Docker 镜像加速结果" })).toBeInTheDocument();
    expect(screen.getByText("docker pull v4.gh-proxy.org/docker/cleverest/crproxy")).toBeInTheDocument();
    expect(screen.getByText(/FROM v4\.gh-proxy\.org\/docker\/cleverest\/crproxy/)).toBeInTheDocument();
  });

  it("auto-converts query param ?q=... on mount and inspects GitHub repos lazily", async () => {
    const user = userEvent.setup();
    mount("/proxy-convert?q=acme%2Fdemo");

    await waitFor(() => expect(apiMocks.inspectGithubRepo).toHaveBeenCalledWith({ owner: "acme", repo: "demo" }));
    expect(await screen.findByText("Demo v1.2")).toBeInTheDocument();
    expect(apiMocks.inspectGithubReadme).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "查看更新日志" }));
    expect(screen.getByText("release").tagName).toBe("STRONG");
    expect(screen.getByText("Added feature")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /README 文档/ }));
    await waitFor(() => expect(apiMocks.inspectGithubReadme).toHaveBeenCalled());
    expect(await screen.findByRole("heading", { level: 1, name: "Acme Demo" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Preview" })).toHaveAttribute(
      "src",
      "https://gh-proxy.org/https://raw.githubusercontent.com/acme/demo/main/assets/preview.png",
    );
    expect(screen.getByText("已加速 1 张图片")).toBeInTheDocument();
    await waitFor(() => expect(document.querySelector(".gh-md-mermaid .pele svg")).not.toBeNull());

    await user.click(screen.getByRole("link", { name: "Homepage" }));
    expect(apiMocks.openAcceleratedUrl).toHaveBeenCalledWith("https://example.com/");

    await user.click(screen.getByRole("link", { name: "中文文档" }));
    await waitFor(() =>
      expect(apiMocks.inspectGithubReadme).toHaveBeenCalledWith({
        owner: "acme",
        repo: "demo",
        branch: "main",
        path: "README.zh-CN.md",
        proxyDomain: "gh-proxy.org",
      }),
    );

    await user.click(screen.getByRole("radio", { name: "源码" }));
    expect(screen.getByText(/# Acme Demo/)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 1, name: "Acme Demo" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "预览" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Acme Demo" })).toBeInTheDocument();
  });

  it("supports paste, clear, and inline validation errors", async () => {
    const user = userEvent.setup();
    feedbackMocks.readTextFromClipboard.mockResolvedValueOnce("podman pull node:20-alpine");
    mount();

    await user.click(screen.getByRole("button", { name: "粘贴剪贴板链接" }));
    expect(await screen.findByText("podman pull v4.gh-proxy.org/docker/node:20-alpine")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "清空输入" }));
    expect(screen.queryByRole("heading", { name: "Docker 镜像加速结果" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "转换" }));
    const alert = screen.getByRole("alert");
    expect(within(alert).getByText("请输入 GitHub、Docker 镜像或 SourceForge 链接")).toBeInTheDocument();
  });

  it("bookmarks a GitHub repo, filters unified favorites, and clicks a favorite to refresh repo details", async () => {
    const user = userEvent.setup();
    const ghItem = {
      owner: "acme",
      repo: "demo",
      note: null,
      includePrerelease: false,
      baseline: "v1.1.0",
      latest: "v1.2.0",
      latestName: "Demo v1.2",
      latestPublishedAt: "2026-06-01T10:00:00Z",
      checkedAt: "2026-06-01T10:05:00Z",
      error: null,
    };
    const storeItem = {
      productId: "9PLM9XGG6VKS",
      title: "ChatGPT",
      architecture: "x64",
      baseline: "1.9.0.0",
      latest: "1.9.0.0",
      checkedAt: "2026-09-30T00:00:00Z",
      error: null,
    };
    favoriteMocks.githubFavoriteAdd.mockResolvedValue([ghItem]);
    favoriteMocks.githubFavoriteAck.mockResolvedValue([{ ...ghItem, baseline: "v1.2.0" }]);
    favoriteMocks.storeFavorites.mockResolvedValue([storeItem]);
    mount("/proxy-convert?q=acme%2Fdemo");

    const addBtn = await screen.findByRole("button", { name: "关注仓库" });
    await user.click(addBtn);
    await waitFor(() => expect(favoriteMocks.githubFavoriteAdd).toHaveBeenCalledWith("acme", "demo"));

    const ghCard = await screen.findByRole("article", { name: "acme/demo" });
    expect(within(ghCard).getByText("有更新")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "已关注" })).toBeDisabled();

    // Filter by source
    await user.click(screen.getByRole("radio", { name: "商店 (1)" }));
    expect(screen.queryByRole("article", { name: "acme/demo" })).not.toBeInTheDocument();
    expect(screen.getByRole("article", { name: "ChatGPT x64" })).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "GitHub (1)" }));
    const refreshedGhCard = screen.getByRole("article", { name: "acme/demo" });
    expect(refreshedGhCard).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "ChatGPT x64" })).not.toBeInTheDocument();

    // Ack update and click 刷新查看 to refresh repo inspection
    await user.click(within(refreshedGhCard).getByRole("button", { name: "确认当前版本" }));
    await waitFor(() => expect(favoriteMocks.githubFavoriteAck).toHaveBeenCalledWith(ghItem));
    await within(refreshedGhCard).findByText("未发现更新");

    apiMocks.inspectGithubRepo.mockClear();
    await user.click(within(refreshedGhCard).getByRole("button", { name: "刷新查看" }));
    await waitFor(() => expect(apiMocks.inspectGithubRepo).toHaveBeenCalledWith({ owner: "acme", repo: "demo" }));

    // Edit note & toggle prerelease -> saves and rechecks automatically
    const updatedItem = { ...ghItem, baseline: "v1.2.0", note: "常用工具", includePrerelease: true };
    const recheckedItem = { ...updatedItem, latest: "v1.3.0-rc.1" };
    favoriteMocks.githubFavoriteUpdate.mockResolvedValue([updatedItem]);
    favoriteMocks.githubFavoriteCheck.mockResolvedValue([recheckedItem]);
    await user.click(within(refreshedGhCard).getByRole("button", { name: "编辑" }));
    await user.type(screen.getByRole("textbox", { name: "acme/demo 备注" }), "常用工具");
    await user.click(screen.getByRole("switch", { name: "acme/demo 包含预发布版本" }));
    await user.click(within(refreshedGhCard).getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(favoriteMocks.githubFavoriteUpdate).toHaveBeenCalledWith(
        { ...ghItem, baseline: "v1.2.0" },
        { note: "常用工具", includePrerelease: true },
      ),
    );
    await waitFor(() => expect(favoriteMocks.githubFavoriteCheck).toHaveBeenCalled());
    expect(await within(refreshedGhCard).findByText("常用工具 · 含预发布")).toBeInTheDocument();
    expect(within(refreshedGhCard).getByText("v1.3.0-rc.1")).toBeInTheDocument();
  });
});

import { formControl } from "./helpers/form-control";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STATE_COPY } from "@/lib/state-copy";
import { TooltipProvider } from "@/components/ui/tooltip";
import DevelopmentWorkbenchPage from "@/pages/toolchains/DevelopmentWorkbenchPage";
import { LegacyToolchainRedirect } from "@/pages/toolchains/LegacyToolchainRedirect";
import { AppSidebar } from "@/components/layout/AppSidebar";
import { BackupsSheet } from "@/components/development/BackupsSheet";
import { developmentKeys } from "@/hooks/useDevelopmentWorkbench";
import {
  defaultProvider,
  filterDevelopmentSources,
  filterDevelopmentTools,
  isDevelopmentOperationActive,
  toolHealth,
} from "@/lib/development-workbench";
import { providersForTool } from "@/lib/development-workbench";
import {
  WORKBENCH_GROUPS,
  componentChips,
  managerFor,
  panelsOf,
  providerFor,
  resolveGroup,
  sourcesOfGroup,
  toolRole,
  versionRows,
} from "@/components/development/workbench-model";
import { SIDEBAR_NAV_GROUPS, getVisibleNavGroups } from "@/lib/nav-groups";
import type {
  WorkbenchActionRequest,
  WorkbenchScan,
  WorkbenchSource_Serialize as WorkbenchSource,
  WorkbenchTool,
} from "@/lib/generated/specta-bindings";

const mocks = vi.hoisted(() => ({
  scan: vi.fn(),
  preview: vi.fn(),
  start: vi.fn(),
  operations: vi.fn(),
  cancel: vi.fn(),
  versions: vi.fn(),
  installation: vi.fn(),
  sources: vi.fn(),
  test: vi.fn(),
  configPreview: vi.fn(),
  apply: vi.fn(),
  applyLayers: vi.fn(),
  backups: vi.fn(),
  restore: vi.fn(),
  customSources: vi.fn(),
  saveCustom: vi.fn(),
  deleteCustom: vi.fn(),
}));
vi.mock("@/lib/development-workbench-api", () => ({
  scanDevelopmentWorkbench: mocks.scan,
  previewDevelopmentAction: mocks.preview,
  startDevelopmentAction: mocks.start,
  listDevelopmentOperations: mocks.operations,
  cancelDevelopmentOperation: mocks.cancel,
  listDevelopmentVersions: mocks.versions,
  checkDevelopmentInstallation: mocks.installation,
  scanDevelopmentSources: mocks.sources,
  testDevelopmentDownload: mocks.test,
  previewDevelopmentSourceLayers: mocks.configPreview,
  applyDevelopmentSourceLayers: mocks.applyLayers,
  applyDevelopmentSource: mocks.apply,
  listDevelopmentBackups: mocks.backups,
  previewDevelopmentRestore: mocks.restore,
  listDevelopmentCustomSources: mocks.customSources,
  saveDevelopmentCustomSource: mocks.saveCustom,
  deleteDevelopmentCustomSource: mocks.deleteCustom,
}));
vi.mock("@/lib/tools-constants", async (original) => ({
  ...(await original<typeof import("@/lib/tools-constants")>()),
  isTauriRuntime: () => true,
}));

function tool(id: string, ecosystem: string, status = "ready"): WorkbenchTool {
  return {
    id,
    label: id === "rustc" ? "Rust" : id === "go" ? "Go" : id,
    ecosystem,
    status,
    instances:
      status === "missing"
        ? []
        : [
            {
              path: `C:\\tools\\${id}.exe`,
              version: `${id} 1.2.3`,
              manager: "external",
              active: true,
              status: "ready",
              evidence: `${id} --version returned 1.2.3`,
            },
          ],
  };
}
const tools = [
  tool("node", "javascript"),
  tool("nvm", "javascript"),
  tool("python", "python", "missing"),
  tool("uv", "python"),
  tool("rustc", "rust"),
  tool("rustup", "rust"),
  tool("cargo", "rust"),
  tool("go", "go"),
  tool("winget", "system"),
];
const snapshot: WorkbenchScan = {
  checkedAtMs: 1000,
  context: "应用进程 PATH，不代表已有终端",
  directory: "C:\\Users\\test",
  tools,
  issues: [],
  facts: [],
  pathEntries: [],
};
const sources: WorkbenchSource[] = [
  {
    id: "rustup",
    label: "Rust 工具链下载",
    ecosystem: "rust",
    value: "https://static.rust-lang.org",
    origin: "process",
    status: "observed",
    layers: [],
    testUrl: "https://static.rust-lang.org/dist/channel-rust-stable.toml.sha256",
  },
  {
    id: "cargo",
    label: "Cargo crates.io 索引",
    ecosystem: "rust",
    value: "sparse+https://index.crates.io/",
    origin: "default",
    status: "inferred",
    layers: [],
    testUrl: "https://index.crates.io/config.json",
  },
  {
    id: "go",
    label: "Go 模块代理",
    ecosystem: "go",
    value: "https://proxy.golang.org,direct",
    origin: "go env GOPROXY",
    status: "verified",
    layers: [],
    testUrl: "https://proxy.golang.org",
  },
];
const clients: QueryClient[] = [];
beforeEach(() => {
  // Radix Select uses browser pointer capture and scrolling, absent in jsdom.
  HTMLElement.prototype.hasPointerCapture ??= () => false;
  HTMLElement.prototype.setPointerCapture ??= () => {};
  HTMLElement.prototype.releasePointerCapture ??= () => {};
  HTMLElement.prototype.scrollIntoView ??= () => {};
  mocks.customSources.mockResolvedValue([]);
  mocks.deleteCustom.mockResolvedValue(undefined);
  vi.clearAllMocks();
  mocks.scan.mockResolvedValue(snapshot);
  mocks.installation.mockResolvedValue({
    packageId: "GoLang.Go",
    scope: "user",
    status: "not_found",
    versions: [],
    evidence: "No match",
    checkedAtMs: 1000,
  });
  mocks.operations.mockResolvedValue([]);
  mocks.sources.mockResolvedValue(sources);
  mocks.backups.mockResolvedValue([]);
  mocks.preview.mockImplementation(async (request: WorkbenchActionRequest) => ({
    token: "bound-plan",
    request,
    program: "C:\\tools\\winget.exe",
    args: [request.operation, "--id", "GoLang.Go", "--version", request.version],
    directory: "C:\\Users\\test",
    impact: ["仅修改所选作用域"],
    evidence: "GoLang.Go 1.2.3",
    expiresAtMs: Date.now() + 300000,
  }));
  const started = {
    id: "operation-1",
    tool: "go",
    operation: "install",
    state: "needs_verification",
    startedAtMs: 1000,
    finishedAtMs: 2000,
    command: "winget install GoLang.Go",
    logs: "installer finished",
    exitCode: 0,
    verification: "命令已退出，当前 PATH 仍待验证",
  };
  mocks.start.mockImplementation(async () => {
    mocks.operations.mockResolvedValue([started]);
    return started;
  });
  mocks.configPreview.mockResolvedValue({
    token: "config-plan",
    source: "go",
    value: "https://proxy.golang.org,direct",
    layers: [
      {
        scope: "env",
        target: "GOPROXY",
        before: "unset",
        after: "https://proxy.golang.org,direct",
      },
    ],
    impact: ["仅写入 Windows 用户环境变量"],
    expiresAtMs: Date.now() + 300000,
  });
  mocks.applyLayers.mockResolvedValue("配置已写入并回读确认");
  mocks.apply.mockResolvedValue("配置已写入并回读确认");
});
afterEach(() => {
  cleanup();
  clients.forEach((client) => client.clear());
  clients.length = 0;
});

function mount(page: React.ReactNode, path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  clients.push(client);
  return render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <MemoryRouter initialEntries={[path]}>{page}</MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

function resultStatus() {
  return screen.getByRole("status", { name: "筛选结果" });
}
function availabilityGroup() {
  return screen.getByRole("group", { name: "按可用性筛选" });
}

describe("development maintenance navigation and models", () => {
  it("merges diagnostics, tools and sources into one development entry", () => {
    expect(SIDEBAR_NAV_GROUPS.find((group) => group.key === "dev")?.items.map((entry) => entry.label)).toEqual([
      "开发环境",
      "DSH 插件更新",
      "接口压测",
      "决策模型试验台",
    ]);
    expect(SIDEBAR_NAV_GROUPS.find((group) => group.key === "assets")?.items).toEqual([
      { id: "assets-models", toolId: "toolchains", label: "模型仓库", path: "/assets/models" },
      { id: "assets-memory", toolId: "toolchains", label: "显存估算", path: "/assets/memory" },
      { id: "assets-images", toolId: "toolchains", label: "容器镜像", path: "/assets/images" },
      { id: "assets-materials", toolId: "toolchains", label: "素材搜索", path: "/assets/materials" },
      { id: "proxy-convert", toolId: "proxy-convert", label: "获取与加速", path: "/proxy-convert" },
    ]);
    expect(
      getVisibleNavGroups(new Set(["toolchains"]))
        .flatMap((group) => group.items)
        .map((item) => item.label),
    ).toContain("开发环境");
    expect(providersForTool("rustc")[0].id).toBe("rustup");
    expect(providersForTool("go")[0].id).toBe("winget");
    expect(providersForTool("cargo")).toHaveLength(0);
    expect(defaultProvider(tools[0], tools)).toBe("nvm");
    expect(filterDevelopmentTools(tools, "rust", "cargo").map((item) => item.id)).toEqual(["cargo"]);
    expect(filterDevelopmentSources(sources, "go", "").map((item) => item.id)).toEqual(["go"]);
    expect(isDevelopmentOperationActive({ state: "needs_verification" })).toBe(false);
    expect(isDevelopmentOperationActive({ state: "cancel_requested" })).toBe(true);
  });

  it("keeps ownership narrow: managers from WinGet, runtimes from managers, components from their host", () => {
    // 管理器由 WinGet 装：Node 的版本来源只剩 nvm，WinGet 不再直接装组件。
    expect(providersForTool("node").map((provider) => provider.id)).toEqual(["nvm"]);
    expect(providersForTool("nvm").map((provider) => provider.id)).toEqual(["winget"]);
    expect(providersForTool("uv").map((provider) => provider.id)).toEqual(["winget"]);
    expect(providersForTool("rustup").map((provider) => provider.id)).toEqual(["winget"]);
    // 没有管理器的工具由 WinGet 单版本管理。
    for (const id of ["go", "git", "gh", "bun"]) {
      expect(providersForTool(id).map((provider) => provider.id)).toEqual(["winget"]);
    }
    // 组件随宿主，不单独出现在来源里。
    for (const id of ["npm", "pnpm", "corepack", "pip", "cargo"]) expect(providersForTool(id)).toEqual([]);
    expect(toolRole("node")).toBe("runtime");
    expect(toolRole("nvm")).toBe("manager");
    expect(toolRole("cargo")).toBe("component");
    expect(toolRole("go")).toBe("single");
    expect(managerFor(tools[0], tools)?.id).toBe("nvm");
    expect(providerFor(tools[0], tools)).toBe("nvm");
    expect(
      providerFor(
        tools.find((item) => item.id === "python")!,
        tools,
      ),
    ).toBe("uv");
    expect(
      providerFor(
        tools.find((item) => item.id === "go")!,
        tools,
      ),
    ).toBe("winget");
    expect(
      componentChips(
        tools.find((item) => item.id === "rustc")!,
        tools,
      ),
    ).toEqual([{ id: "cargo", label: "cargo", version: "1.2.3" }]);
    expect(WORKBENCH_GROUPS.map((group) => group.label)).toEqual(["基础环境", "JavaScript", "Python", "Rust", "Go"]);
    expect(resolveGroup("git").id).toBe("base");
    expect(resolveGroup("system").id).toBe("base");
    expect(resolveGroup("rust").id).toBe("rust");
    expect(panelsOf(tools, resolveGroup("javascript")).map((item) => item.id)).toEqual(["node", "nvm"]);
    expect(panelsOf(tools, resolveGroup("rust")).map((item) => item.id)).toEqual(["rustc", "rustup"]);
    expect(panelsOf(tools, resolveGroup("base")).map((item) => item.id)).toEqual(["winget"]);
    expect(sourcesOfGroup(sources, resolveGroup("rust")).map((item) => item.id)).toEqual(["rustup", "cargo"]);
  });

  it("pins the current version and sorts installed versions newest first", () => {
    const rows = versionRows({
      provider: "nvm",
      tool: tools[0],
      facts: [
        {
          toolId: "nvm",
          label: "nvm 已安装版本",
          value: "| 20.1.0 |\n| 10.2.0 |\n| 18.1.0 | Currently using 64-bit executable",
          status: "observed",
        },
      ],
    });
    expect(rows.current.map((row) => row.version)).toEqual(["18.1.0", "1.2.3"]);
    expect(rows.installed.map((row) => row.version)).toEqual(["20.1.0", "10.2.0"]);
    expect(toolHealth(tools[0], false)).toBe("ready");
  });
});

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

describe("retired routes", () => {
  it.each([
    ["/toolchains/install?tool=go", "tools", { tool: "go" }],
    ["/toolchains/dev", "tools", {}],
    ["/mirrors?ecosystem=rust", "sources", { ecosystem: "rust" }],
  ])("keeps %s as a deep link into the merged workbench", (from, tab, extra) => {
    render(
      <MemoryRouter initialEntries={[from]}>
        <Routes>
          <Route path="/toolchains/dev" element={<LegacyToolchainRedirect tab="tools" />} />
          <Route path="/toolchains/install" element={<LegacyToolchainRedirect tab="tools" />} />
          <Route path="/mirrors" element={<LegacyToolchainRedirect tab="sources" />} />
          <Route path="/toolchains" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>,
    );
    const url = new URL(screen.getByTestId("location").textContent ?? "", "http://local");
    expect(url.pathname).toBe("/toolchains");
    expect(url.searchParams.get("tab")).toBe(tab);
    for (const [key, value] of Object.entries(extra)) expect(url.searchParams.get(key)).toBe(value);
  });
});

describe("development issue badge", () => {
  it("shows the cached issue count on the merged navigation entry", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(developmentKeys.scan, {
      ...snapshot,
      issues: [{ id: "issue", toolId: "python", severity: "warning", title: "t", detail: "d", action: "a" }],
    });
    clients.push(client);
    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <MemoryRouter initialEntries={["/"]}>
            <AppSidebar
              expanded
              enabledToolIds={new Set(["toolchains"])}
              settingsActive={false}
              pageAgentActive={false}
              onToggleExpand={() => {}}
              onTogglePageAgent={() => {}}
            />
          </MemoryRouter>
        </TooltipProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("link", { name: "开发环境，1 项需处理" })).toBeInTheDocument();
  });
  it("starts one background scan so the badge needs no workbench visit", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    clients.push(client);
    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <MemoryRouter initialEntries={["/"]}>
            <AppSidebar
              expanded
              enabledToolIds={new Set(["toolchains"])}
              settingsActive={false}
              pageAgentActive={false}
              onToggleExpand={() => {}}
              onTogglePageAgent={() => {}}
            />
          </MemoryRouter>
        </TooltipProvider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(mocks.scan).toHaveBeenCalledTimes(1), { timeout: 5_000 });
  });
  it("does not scan when the development entry is disabled", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    clients.push(client);
    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <MemoryRouter initialEntries={["/"]}>
            <AppSidebar
              expanded
              enabledToolIds={new Set(["file-base64"])}
              settingsActive={false}
              pageAgentActive={false}
              onToggleExpand={() => {}}
              onTogglePageAgent={() => {}}
            />
          </MemoryRouter>
        </TooltipProvider>
      </QueryClientProvider>,
    );
    await new Promise((resolve) => setTimeout(resolve, 3_200));
    expect(mocks.scan).not.toHaveBeenCalled();
  });
});

describe("tool workbench", () => {
  it("puts issues first, keeps optional missing tools out of faults, and opens management on demand", async () => {
    mocks.scan.mockResolvedValue({
      ...snapshot,
      issues: [
        {
          id: "issue-pip",
          toolId: "python",
          severity: "warning",
          title: "pip 已发现，但当前 PATH 不可见",
          detail: "C:\\Users\\test\\Python\\Scripts\\pip.exe",
          action: "检查终端初始化，在工具详情核对路径。",
        },
      ],
    });
    mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=tools&ecosystem=python");
    const panel = await screen.findByRole("region", { name: "python 生态面板" });
    expect(panel).toHaveTextContent("需处理");
    expect(within(panel).getByText("pip 已发现，但当前 PATH 不可见")).toBeVisible();
    expect(within(availabilityGroup()).getByRole("button", { name: "只看需要处理" })).toBeInTheDocument();
    expect(resultStatus()).toHaveTextContent("显示 8 / 8 个生态面板");
    await userEvent.click(within(availabilityGroup()).getByRole("button", { name: "只看需要处理" }));
    expect(resultStatus()).toHaveTextContent("显示 1 / 8 个生态面板");
    await userEvent.click(within(panel).getByRole("tab", { name: "版本" }));
    expect(await screen.findByRole("button", { name: "查询可用版本" })).toBeVisible();
    expect(mocks.preview).not.toHaveBeenCalled();
  });
  it("keeps one fix action on the issue line and opens the environment editor", async () => {
    mocks.scan.mockResolvedValue({
      ...snapshot,
      issues: [
        {
          id: "issue-pip",
          toolId: "python",
          severity: "warning",
          title: "python 已发现，但当前 PATH 不可见",
          detail: "C:\\Python\\Scripts",
          action: "检查安装器或管理器的终端初始化。",
        },
      ],
    });
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}
      >
        <TooltipProvider>
          <MemoryRouter initialEntries={["/toolchains?tab=tools&ecosystem=python"]}>
            <Routes>
              <Route path="/toolchains" element={<DevelopmentWorkbenchPage />} />
              <Route path="/env" element={<LocationProbe />} />
            </Routes>
          </MemoryRouter>
        </TooltipProvider>
      </QueryClientProvider>,
    );
    const fix = await screen.findByRole("button", { name: "打开环境变量" });
    expect(screen.getAllByRole("button", { name: "打开环境变量" })).toHaveLength(1);
    await userEvent.click(fix);
    expect(screen.getByTestId("location")).toHaveTextContent("/env");
  });
  it("shows the last change and verification state under the version", async () => {
    mocks.operations.mockResolvedValue([
      {
        id: "operation-done",
        tool: "go",
        operation: "upgrade",
        state: "succeeded",
        startedAtMs: Date.now() - 200_000,
        finishedAtMs: Date.now() - 150_000,
        command: "winget upgrade GoLang.Go",
        logs: "done",
        exitCode: 0,
        verification: "verified",
      },
    ]);
    mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=tools&ecosystem=go");
    const panel = await screen.findByRole("region", { name: "Go 生态面板" });
    expect(await within(panel).findByText(/分钟前 · 验证通过/)).toBeInTheDocument();
  });
  it("switches tools from the collapsible tree and filters panels by search", async () => {
    mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=tools");
    expect(await screen.findByRole("region", { name: "winget 生态面板" })).toBeInTheDocument();
    expect(resultStatus()).toHaveTextContent("显示 8 / 8 个生态面板");
    await userEvent.click(screen.getByRole("button", { name: "Rust" }));
    expect(await screen.findByRole("region", { name: "Rust 生态面板" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Go 生态面板" })).not.toBeInTheDocument();
    await userEvent.type(screen.getByRole("textbox", { name: "搜索工具、版本或路径" }), "cargo");
    expect(resultStatus()).toHaveTextContent("显示 1 / 8 个生态面板");
    expect(screen.getByRole("region", { name: "Rust 生态面板" })).toBeInTheDocument();
  });
  it("shows a failed scan instead of treating it as a healthy empty system", async () => {
    mocks.scan.mockRejectedValueOnce(new Error("读取权限不足"));
    mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=tools");
    expect(await screen.findByText("环境检测失败")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "工具分组" })).not.toBeInTheDocument();
  });
  it("keeps PATH evidence collapsed and focusable only when entries exist", async () => {
    mocks.scan.mockResolvedValue({
      ...snapshot,
      pathEntries: [{ index: 0, path: "C:\\go\\bin", exists: true, duplicate: false }],
    });
    mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=tools");
    await userEvent.click(await screen.findByText("PATH · 1"));
    expect(screen.getByText("C:\\go\\bin")).toBeVisible();
    expect(screen.getByRole("region", { name: "当前应用进程 PATH 目录" })).toHaveAttribute("tabindex", "0");
  });
});

describe("management plans", () => {
  it("verifies WinGet installed versions before actions and isolates scope changes", async () => {
    mocks.installation.mockImplementation(async (_tool: string, scope: string) => ({
      packageId: "GoLang.Go",
      scope,
      status: scope === "user" ? "verified" : "not_found",
      versions: scope === "user" ? ["1.2.3"] : [],
      evidence: "Go GoLang.Go 1.2.3",
      checkedAtMs: 1000,
    }));
    mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=tools&tool=go");
    await userEvent.click(await screen.findByRole("tab", { name: "版本" }));
    expect(await screen.findByText("WinGet 已登记 · 当前用户")).toBeInTheDocument();
    expect(mocks.installation).toHaveBeenCalledWith("go", "user");
    expect(screen.queryByRole("button", { name: "安装 1.2.3" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "移除 1.2.3" }));
    expect(mocks.preview).toHaveBeenCalledWith({
      tool: "go",
      provider: "winget",
      operation: "uninstall",
      version: "1.2.3",
      scope: "user",
    });
    expect(mocks.start).not.toHaveBeenCalled();
    await userEvent.click(
      within(await screen.findByRole("dialog", { name: /移除 1.2.3 · Go/ })).getByRole("button", { name: "取消" }),
    );
    await userEvent.click(formControl(screen.getByRole("combobox", { name: "安装作用域" })));
    await userEvent.click(screen.getByRole("option", { name: "计算机 · 可能需要管理员权限" }));
    expect(
      await screen.findByText("本机检测到的版本不在所选作用域的安装记录里；升级与移除需要先核验。"),
    ).toBeInTheDocument();
    expect(screen.queryByText("WinGet 已登记 · 当前用户")).not.toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "已安装" })).getByText("本机检测到 · 作用域内无登记"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "移除 1.2.3" })).not.toBeInTheDocument();
  });
  it("shows a failed installation query without claiming absence or allowing removal", async () => {
    mocks.installation.mockRejectedValue(new Error("软件源不可用"));
    mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=tools&tool=go");
    await userEvent.click(await screen.findByRole("tab", { name: "版本" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("软件源不可用");
    expect(screen.getByText("本机检测到 · 核验失败")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "移除 1.2.3" })).not.toBeInTheDocument();
    expect(mocks.preview).not.toHaveBeenCalled();
  });
  it("previews Go version and impact, sends only the confirmed token, and records the operation", async () => {
    mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=tools&tool=go");
    await userEvent.click(await screen.findByRole("tab", { name: "版本" }));
    const installable = await screen.findByRole("region", { name: "可安装" });
    await userEvent.type(within(installable).getByLabelText("筛选版本"), "1.2.4");
    await userEvent.click(within(installable).getByRole("button", { name: "安装 1.2.4" }));
    let dialog = await screen.findByRole("dialog", { name: /安装 1.2.4 · Go/ });
    expect(within(dialog).getByText("仅修改所选作用域")).toBeInTheDocument();
    expect(mocks.preview).toHaveBeenCalledWith({
      tool: "go",
      provider: "winget",
      operation: "install",
      version: "1.2.4",
      scope: "user",
    });
    expect(mocks.start).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    expect(mocks.start).not.toHaveBeenCalled();
    await userEvent.click(within(installable).getByRole("button", { name: "安装 1.2.4" }));
    dialog = await screen.findByRole("dialog", { name: /安装 1.2.4 · Go/ });
    await userEvent.click(within(dialog).getByRole("button", { name: "确认执行" }));
    await waitFor(() => expect(mocks.start).toHaveBeenCalledWith("bound-plan"));
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: /操作记录/ }));
    expect(
      await within(screen.getByRole("dialog", { name: "操作记录" })).findByText("已执行，待验证"),
    ).toBeInTheDocument();
  });
  it("upgrades a single-version tool to the newest WinGet version without listing candidates", async () => {
    mocks.installation.mockResolvedValue({
      packageId: "GoLang.Go",
      scope: "user",
      status: "verified",
      versions: ["1.2.3"],
      evidence: "Go GoLang.Go 1.2.3",
      checkedAtMs: 1000,
    });
    mocks.versions.mockResolvedValue("1.2.3\n1.2.2");
    mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=tools&ecosystem=go");
    const panel = await screen.findByRole("region", { name: "Go 生态面板" });
    const upgrade = await within(panel).findByRole("button", { name: "升级" });
    await waitFor(() => expect(upgrade).toBeEnabled());
    await userEvent.click(upgrade);
    expect(mocks.versions).toHaveBeenCalledWith("go", "winget");
    expect(mocks.preview).toHaveBeenCalledWith({
      tool: "go",
      provider: "winget",
      operation: "upgrade",
      version: "1.2.3",
      scope: "user",
    });
    expect(screen.queryByRole("button", { name: "安装 1.2.2" })).not.toBeInTheDocument();
    const dialog = await screen.findByRole("dialog", { name: /升级 1.2.3 · Go/ });
    await userEvent.click(within(dialog).getByRole("button", { name: "确认执行" }));
    await waitFor(() => expect(mocks.start).toHaveBeenCalledWith("bound-plan"));
  });
  it("opens the version tab from the panel's install entry", async () => {
    mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=tools&ecosystem=javascript");
    const panel = await screen.findByRole("region", { name: "node 生态面板" });
    await userEvent.click(within(panel).getByRole("button", { name: "安装新版本" }));
    expect(await within(panel).findByRole("button", { name: "查询可用版本" })).toBeVisible();
  });
  it("requires a new preview after a rejected plan", async () => {
    mocks.start.mockRejectedValueOnce(new Error("管理器文件或 PATH 已变化，请重新预览"));
    mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=tools&tool=go");
    await userEvent.click(await screen.findByRole("tab", { name: "版本" }));
    const installable = await screen.findByRole("region", { name: "可安装" });
    await userEvent.type(within(installable).getByLabelText("筛选版本"), "1.2.4");
    await userEvent.click(within(installable).getByRole("button", { name: "安装 1.2.4" }));
    await userEvent.click(
      within(await screen.findByRole("dialog", { name: /安装 1.2.4 · Go/ })).getByRole("button", { name: "确认执行" }),
    );
    expect(await screen.findByText(/管理器文件或 PATH 已变化/)).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: /安装 1.2.4 · Go/ })).not.toBeInTheDocument();
  });
  it("does not enable Rust management when rustup is unavailable", async () => {
    mocks.scan.mockResolvedValueOnce({
      ...snapshot,
      tools: tools.map((item) => (item.id === "rustup" ? { ...item, status: "missing", instances: [] } : item)),
    });
    mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=tools&tool=rustc");
    await userEvent.click(await screen.findByRole("tab", { name: "版本" }));
    expect(await screen.findByRole("button", { name: "查询可用版本" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "查看管理器安装" }));
    expect(await screen.findByRole("dialog", { name: "rustup" })).toBeInTheDocument();
  });
  it("lists available versions before choosing an action and never executes a query", async () => {
    mocks.versions.mockResolvedValue("1.2.3\n1.2.2");
    mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=tools&tool=go");
    await userEvent.click(await screen.findByRole("tab", { name: "版本" }));
    await userEvent.click(await screen.findByRole("button", { name: "查询可用版本" }));
    expect(await screen.findByRole("button", { name: "安装 1.2.2" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "查看版本查询原始输出" }));
    expect(await screen.findByText(/1.2.3\s+1.2.2/)).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(mocks.versions).toHaveBeenCalledWith("go", "winget");
    expect(mocks.preview).not.toHaveBeenCalled();
    expect(mocks.start).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "安装 1.2.2" }));
    expect(mocks.preview).toHaveBeenCalledWith(expect.objectContaining({ version: "1.2.2", operation: "install" }));
  });
  it("uses only the manager installation evidence for the current runtime", async () => {
    mocks.scan.mockResolvedValueOnce({
      ...snapshot,
      facts: [
        {
          toolId: "nvm",
          label: "nvm 已安装版本",
          value: "| 20.1.0 |\n| 18.1.0 | Currently using 64-bit executable",
          status: "observed",
        },
      ],
    });
    mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=tools&tool=node");
    await userEvent.click(await screen.findByRole("tab", { name: "版本" }));
    expect(await screen.findByRole("button", { name: "切换到 20.1.0" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "移除 20.1.0" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "安装 20.1.0" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "移除 20.1.0" }));
    expect(mocks.preview).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "nvm", version: "20.1.0", operation: "uninstall" }),
    );
    const planDialogs = await screen.findAllByRole("dialog");
    await userEvent.click(within(planDialogs[planDialogs.length - 1]).getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("combobox", { name: "管理器" })).not.toBeInTheDocument();
  });
  it("disables a running operation's stop action and announces the in-flight request", async () => {
    mocks.operations.mockResolvedValue([
      {
        id: "operation-running",
        tool: "go",
        operation: "install",
        state: "running",
        startedAtMs: 1000,
        finishedAtMs: null,
        command: "winget install GoLang.Go",
        logs: "正在安装",
        exitCode: null,
        verification: null,
      },
    ]);
    let finishCancel!: () => void;
    mocks.cancel.mockImplementation(() => new Promise<void>((resolve) => (finishCancel = resolve)));
    mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=tools");

    await userEvent.click(await screen.findByRole("button", { name: /操作记录/ }));
    const dialog = await screen.findByRole("dialog", { name: "操作记录" });
    await userEvent.click(within(dialog).getByRole("button", { name: "停止本次命令" }));

    expect(mocks.cancel).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole("button", { name: "正在请求停止…" })).toBeDisabled();
    expect(within(dialog).getByRole("status")).toHaveTextContent("正在请求停止 go 命令");
    finishCancel();
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "停止本次命令" })).toBeEnabled());
  });
});

describe("software sources and download diagnostics", () => {
  it("keeps Rust toolchain distribution separate from Cargo, and never auto-probes addresses", async () => {
    mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=sources&ecosystem=rust&source=rustup");
    const editor = await screen.findByRole("region", { name: "Rust 工具链下载 软件源" });
    const list = screen.getByRole("region", { name: "Rust 软件源" });
    expect(within(list).getByText("Cargo crates.io 索引")).toBeInTheDocument();
    expect(within(list).queryByText("Go 模块代理")).not.toBeInTheDocument();
    expect(within(editor).getByRole("heading", { name: "Rust 工具链下载" })).toBeInTheDocument();
    expect(mocks.test).not.toHaveBeenCalled();
    expect(mocks.customSources).not.toHaveBeenCalled();
    expect(within(editor).getByRole("group", { name: "内置预设" })).toBeVisible();
    expect(within(editor).getByRole("tab", { name: "我的镜像" })).toBeVisible();
    await userEvent.click(within(editor).getByRole("tab", { name: "证据" }));
    expect(within(editor).getByText("写入位置")).toBeInTheDocument();
  });
  it("retains the tested URL when the input changes", async () => {
    mocks.test.mockResolvedValueOnce({
      url: "https://static.rust-lang.org/dist/channel-rust-stable.toml.sha256",
      checkedAtMs: 1000,
      elapsedMs: 35,
      status: "auth_error",
      httpStatus: 403,
      detail: "服务拒绝访问，不代表镜像失效",
    });
    mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=sources&ecosystem=rust&source=rustup");
    await userEvent.click(await screen.findByRole("tab", { name: "证据" }));
    await userEvent.click(screen.getByRole("button", { name: "测试此地址" }));
    expect(await screen.findByText("访问被拒绝")).toBeInTheDocument();
    fireEvent.change(formControl(screen.getByLabelText("待测地址")), { target: { value: "https://other.example/" } });
    expect(screen.getByText(/此结果属于历史测试地址/)).toBeInTheDocument();
    expect(mocks.test).toHaveBeenCalledTimes(1);
  });
  it("keeps a failed download-address test next to the input", async () => {
    mocks.test.mockRejectedValueOnce(new Error("DNS lookup failed"));
    mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=sources&ecosystem=rust&source=rustup");
    await userEvent.click(await screen.findByRole("tab", { name: "证据" }));
    await userEvent.click(screen.getByRole("button", { name: "测试此地址" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("DNS lookup failed");
    expect(mocks.applyLayers).not.toHaveBeenCalled();
  });
  it("previews a single Go configuration layer and applies only after confirmation", async () => {
    mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=sources&ecosystem=go&source=go");
    await userEvent.click(await screen.findByRole("radio", { name: /Go 官方/ }));
    await userEvent.click(screen.getByRole("button", { name: "预览变更" }));
    expect(mocks.configPreview).toHaveBeenCalledWith("go", ["env"], "https://proxy.golang.org,direct");
    expect(mocks.applyLayers).not.toHaveBeenCalled();
    expect(screen.getByText("GOPROXY")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: /变更预览/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "确认应用" }));
    await waitFor(() => expect(mocks.applyLayers).toHaveBeenCalledWith("config-plan"));
  });
  it("selects a Rust mirror without writing or testing, and previews only its distribution address", async () => {
    mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=sources&ecosystem=rust&source=rustup");
    await userEvent.click(await screen.findByRole("radio", { name: "RsProxy" }));
    expect(formControl(screen.getByLabelText("新地址"))).toHaveValue("https://rsproxy.cn");
    expect(screen.getByRole("link", { name: "RsProxy使用说明" })).toHaveAttribute("href", "https://rsproxy.cn/");
    await userEvent.click(screen.getByRole("tab", { name: "证据" }));
    expect(formControl(screen.getByLabelText("待测地址"))).toHaveValue(
      "https://rsproxy.cn/dist/channel-rust-stable.toml.sha256",
    );
    await userEvent.click(screen.getByRole("tab", { name: "配置" }));
    expect(mocks.test).not.toHaveBeenCalled();
    expect(mocks.configPreview).not.toHaveBeenCalled();
    expect(mocks.applyLayers).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "预览变更" }));
    await waitFor(() => expect(mocks.configPreview).toHaveBeenCalledWith("rustup", ["env"], "https://rsproxy.cn"));
    expect(mocks.applyLayers).not.toHaveBeenCalled();
  });
  it("uses arrow keys to select a mirror preset", async () => {
    mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=sources&ecosystem=rust&source=rustup");
    const official = await screen.findByRole("radio", { name: /Rust 官方/ });
    official.focus();
    await userEvent.keyboard("{ArrowRight}");
    const rsproxy = screen.getByRole("radio", { name: "RsProxy" });
    expect(rsproxy).toHaveFocus();
    await waitFor(() => {
      expect(rsproxy).toHaveAttribute("aria-checked", "true");
      expect(formControl(screen.getByLabelText("新地址"))).toHaveValue("https://rsproxy.cn");
    });
    const custom = screen.getByRole("radio", { name: "自定义地址" });
    await userEvent.keyboard("{End}");
    expect(custom).toHaveFocus();
    expect(custom).toHaveAttribute("aria-checked", "true");
    expect(mocks.configPreview).not.toHaveBeenCalled();
  });
  it("switches edited preset URLs to custom without discarding the user's address", async () => {
    mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=sources&ecosystem=go&source=go");
    await userEvent.click(await screen.findByRole("radio", { name: "Goproxy.cn" }));
    fireEvent.change(formControl(screen.getByLabelText("新地址")), {
      target: { value: "https://company.example/go,direct" },
    });
    expect(screen.getByRole("radio", { name: "自定义地址" })).toBeChecked();
    expect(formControl(screen.getByLabelText("新地址"))).toHaveValue("https://company.example/go,direct");
    expect(screen.queryByRole("link", { name: "Goproxy.cn使用说明" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "预览变更" }));
    await waitFor(() =>
      expect(mocks.configPreview).toHaveBeenCalledWith("go", ["env"], "https://company.example/go,direct"),
    );
  });
  it("uses a file replacement for Cargo and does not reuse a Rust distribution draft", async () => {
    mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=sources&ecosystem=rust&source=rustup");
    await userEvent.click(await screen.findByRole("radio", { name: "RsProxy" }));
    await userEvent.click(screen.getByRole("button", { name: "配置 Cargo crates.io 索引" }));
    expect(await screen.findByRole("region", { name: "Cargo crates.io 索引 软件源" })).toBeInTheDocument();
    expect(formControl(screen.getByLabelText("新地址"))).toHaveValue("");
    await userEvent.click(screen.getByRole("radio", { name: "RsProxy" }));
    expect(formControl(screen.getByLabelText("新地址"))).toHaveValue("sparse+https://rsproxy.cn/index/");
    await userEvent.click(screen.getByRole("button", { name: "预览变更" }));
    await waitFor(() =>
      expect(mocks.configPreview).toHaveBeenCalledWith("cargo", ["file"], "sparse+https://rsproxy.cn/index/"),
    );
  });
});

describe("saved company mirrors", () => {
  const saved = {
    id: "corp-mirror",
    source: "go",
    name: "公司 Go",
    value: "https://mirror.corp/go,direct",
    testUrl: null,
    note: "内网可用",
    revision: 1,
  };
  it("saves a named mirror and reloads it without applying or probing", async () => {
    let rows: (typeof saved)[] = [];
    mocks.customSources.mockImplementation(async () => rows);
    mocks.saveCustom.mockImplementation(async () => {
      rows = [saved];
      return saved;
    });
    const view = mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=sources&ecosystem=go&source=go");
    await userEvent.click(await screen.findByRole("tab", { name: "我的镜像" }));
    await userEvent.click(await screen.findByRole("button", { name: "新增镜像" }));
    expect(formControl(screen.getByLabelText("测试地址（可选）"))).toHaveValue("");
    fireEvent.change(formControl(screen.getByLabelText("镜像名称")), { target: { value: saved.name } });
    fireEvent.change(formControl(screen.getByLabelText("镜像地址")), { target: { value: saved.value } });
    fireEvent.change(formControl(screen.getByLabelText("备注（可选）")), { target: { value: saved.note } });
    await userEvent.click(screen.getByRole("button", { name: "保存镜像" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "保存镜像" })).not.toBeInTheDocument());
    expect(mocks.saveCustom).toHaveBeenCalledWith({
      source: "go",
      name: saved.name,
      value: saved.value,
      testUrl: null,
      note: saved.note,
      id: null,
      expectedRevision: null,
    });
    expect(formControl(screen.getByLabelText("新地址"))).toHaveValue(saved.value);
    view.unmount();
    mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=sources&ecosystem=go&source=go");
    await userEvent.click(await screen.findByRole("tab", { name: "我的镜像" }));
    await userEvent.click(await screen.findByRole("button", { name: "选择镜像 公司 Go" }));
    expect(formControl(screen.getByLabelText("新地址"))).toHaveValue(saved.value);
    expect(mocks.configPreview).not.toHaveBeenCalled();
    expect(mocks.applyLayers).not.toHaveBeenCalled();
    expect(mocks.test).not.toHaveBeenCalled();
  });
  it("preserves a draft after a rejected concurrent edit and supports refresh", async () => {
    mocks.customSources.mockResolvedValue([saved]);
    mocks.saveCustom.mockRejectedValue(new Error("镜像记录已变化，请刷新后重新编辑"));
    mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=sources&ecosystem=go&source=go");
    await userEvent.click(await screen.findByRole("tab", { name: "我的镜像" }));
    await userEvent.click(await screen.findByRole("button", { name: "编辑 公司 Go" }));
    fireEvent.change(formControl(screen.getByLabelText("镜像名称")), { target: { value: "公司新源" } });
    await userEvent.click(screen.getByRole("button", { name: "保存镜像" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("镜像记录已变化");
    expect(formControl(screen.getByLabelText("镜像名称"))).toHaveValue("公司新源");
    expect(mocks.saveCustom).toHaveBeenCalledWith(expect.objectContaining({ id: saved.id, expectedRevision: 1 }));
    await userEvent.click(screen.getByRole("button", { name: "取消" }));
    await userEvent.click(screen.getByRole("button", { name: "刷新镜像" }));
    expect(mocks.applyLayers).not.toHaveBeenCalled();
  });
  it("shows deletion impact and only deletes the named record after confirmation", async () => {
    let rows = [saved];
    mocks.customSources.mockImplementation(async () => rows);
    mocks.deleteCustom.mockImplementation(async () => {
      rows = [];
    });
    mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=sources&ecosystem=go&source=go");
    await userEvent.click(await screen.findByRole("tab", { name: "我的镜像" }));
    await userEvent.click(await screen.findByRole("button", { name: "删除 公司 Go" }));
    expect(within(screen.getByRole("dialog", { name: /删除/ })).getByText(/不修改工具当前配置/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(mocks.deleteCustom).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "删除 公司 Go" }));
    await userEvent.click(screen.getByRole("button", { name: "确认删除" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "删除 公司 Go" })).not.toBeInTheDocument());
    expect(mocks.deleteCustom).toHaveBeenCalledWith(saved.id, 1);
    expect(mocks.applyLayers).not.toHaveBeenCalled();
  });
  it("does not expose failed library reads as an empty editable library", async () => {
    mocks.customSources.mockRejectedValue(new Error("镜像库格式无效"));
    mount(<DevelopmentWorkbenchPage />, "/toolchains?tab=sources&ecosystem=go&source=go");
    await userEvent.click(await screen.findByRole("tab", { name: "我的镜像" }));
    expect(await screen.findByText("镜像库读取失败")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "新增镜像" })).toBeDisabled();
    expect(screen.queryByText(STATE_COPY.empty.title)).not.toBeInTheDocument();
  });
});

const batchBackups = [
  {
    id: "backup-file",
    source: "go",
    target: "C:\\Users\\test\\AppData\\Roaming\\go\\env",
    createdAtMs: 2000,
    restored: false,
    batch: "batch-1",
  },
  { id: "backup-env", source: "go", target: "GOPROXY", createdAtMs: 2000, restored: false, batch: "batch-1" },
];

function mountBackups() {
  return mount(<BackupsSheet onClose={() => {}} />, "/toolchains");
}

describe("config backup batches", () => {
  it("shows one card and one restore button per write batch and previews every target", async () => {
    mocks.backups.mockResolvedValue(batchBackups);
    mocks.restore.mockResolvedValue({
      token: "restore-batch",
      source: "go",
      value: "",
      layers: [
        {
          scope: "file",
          target: "C:\\Users\\test\\AppData\\Roaming\\go\\env",
          before: "https://mirror.corp/go,direct",
          after: "https://proxy.golang.org,direct",
        },
        {
          scope: "env",
          target: "GOPROXY",
          before: "https://proxy.golang.org,direct",
          after: "https://mirror.corp/go,direct",
        },
      ],
      impact: [
        "写回备份时的原值；这次恢复本身也会留下新备份，原文件不存在时恢复为空文件。",
        "GOPROXY：备份之后被修改过，保留当前值",
      ],
      expiresAtMs: Date.now() + 300000,
    });
    mountBackups();
    expect(await screen.findByText("2 个目标")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "预览恢复" })).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "预览恢复" }));
    await waitFor(() => expect(mocks.restore).toHaveBeenCalledTimes(1));
    // 批次内任一条都能预览整批：卡片按钮挑第一条未恢复的记录。
    expect(["backup-env", "backup-file"]).toContain(mocks.restore.mock.calls[0]?.[0]);
    const preview = await screen.findByRole("region", { name: "恢复预览 · go" });
    expect(within(preview).getByText("用户配置文件")).toBeInTheDocument();
    expect(within(preview).getByText("用户环境变量")).toBeInTheDocument();
    expect(within(preview).getByText("C:\\Users\\test\\AppData\\Roaming\\go\\env")).toBeInTheDocument();
    expect(within(preview).getByText("GOPROXY")).toBeInTheDocument();
    expect(within(preview).getByText(/保留当前值/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "确认恢复" }));
    await waitFor(() => expect(mocks.applyLayers).toHaveBeenCalledWith("restore-batch"));
    expect(mocks.apply).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("region", { name: "恢复预览 · go" })).not.toBeInTheDocument());
    expect(await screen.findByText("配置已写入并回读确认")).toBeInTheDocument();
    await waitFor(() => expect(mocks.backups).toHaveBeenCalledTimes(2));
  });
  it("keeps records without a batch as single cards and disables a fully restored batch", async () => {
    mocks.backups.mockResolvedValue([
      {
        id: "legacy-a",
        source: "go",
        target: "C:\\Users\\test\\go\\env",
        createdAtMs: 1000,
        restored: false,
        batch: "",
      },
      {
        id: "legacy-b",
        source: "go",
        target: "C:\\Users\\test\\go\\env2",
        createdAtMs: 1000,
        restored: false,
        batch: "",
      },
      {
        id: "done",
        source: "npm",
        target: "C:\\Users\\test\\.npmrc",
        createdAtMs: 3000,
        restored: true,
        batch: "batch-done",
      },
    ]);
    mountBackups();
    expect(await screen.findAllByRole("button", { name: "预览恢复" })).toHaveLength(2);
    expect(screen.getByRole("button", { name: "已恢复" })).toBeDisabled();
    expect(screen.getAllByText("1 个目标")).toHaveLength(3);
  });
});

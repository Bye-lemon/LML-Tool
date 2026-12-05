import { formControl } from "./helpers/form-control";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import DiagnosticsPage from "@/pages/toolchains/DiagnosticsPage";
import ToolManagementPage from "@/pages/toolchains/ToolManagementPage";
import SourceDownloadsPage from "@/pages/toolchains/SourceDownloadsPage";
import {
  defaultProvider,
  filterDevelopmentTools,
  isDevelopmentOperationActive,
  providersForTool,
} from "@/lib/development-workbench";
import { SIDEBAR_NAV_GROUPS } from "@/lib/nav-groups";
import type { WorkbenchActionRequest, WorkbenchScan, WorkbenchSource, WorkbenchTool } from "@/lib/generated/ipc-types";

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
  previewDevelopmentSource: mocks.configPreview,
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
  tool("fnm", "javascript"),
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
    target: "GOPROXY",
    before: "unset",
    after: "https://proxy.golang.org,direct",
    impact: ["仅写入 Windows 用户环境变量"],
    expiresAtMs: Date.now() + 300000,
  });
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

describe("development maintenance navigation and models", () => {
  it("keeps development tools together and gives model and image assets their own entry", () => {
    expect(SIDEBAR_NAV_GROUPS.find((group) => group.key === "dev")?.items.map((entry) => entry.label)).toEqual([
      "环境诊断",
      "工具管理",
      "DSH 插件更新",
      "接口压测",
      "决策模型试验台",
      "软件源与下载",
    ]);
    expect(SIDEBAR_NAV_GROUPS.find((group) => group.key === "assets")?.items).toEqual([
      { id: "assets-models", toolId: "toolchains", label: "模型仓库", path: "/assets/models" },
      { id: "assets-memory", toolId: "toolchains", label: "显存估算", path: "/assets/memory" },
      { id: "assets-images", toolId: "toolchains", label: "容器镜像", path: "/assets/images" },
      { id: "assets-store", toolId: "toolchains", label: "商店软件", path: "/assets/store" },
      { id: "assets-materials", toolId: "toolchains", label: "素材搜索", path: "/assets/materials" },
    ]);
    expect(providersForTool("rustc")[0].id).toBe("rustup");
    expect(providersForTool("go")[0].id).toBe("winget");
    expect(providersForTool("cargo")).toHaveLength(0);
    expect(defaultProvider(tools[0], tools)).toBe("fnm");
    expect(filterDevelopmentTools(tools, "rust", "cargo").map((tool) => tool.id)).toEqual(["cargo"]);
    expect(isDevelopmentOperationActive({ state: "needs_verification" })).toBe(false);
    expect(isDevelopmentOperationActive({ state: "cancel_requested" })).toBe(true);
  });
  it("does not present optional missing tools as faults and passes tool context to management", async () => {
    mount(<DiagnosticsPage />, "/toolchains/dev");
    expect(await screen.findByText(/当前筛选范围内未发现已识别的问题/)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /工具状态/ })).toBeVisible();
    expect(screen.getByRole("region", { name: "需要处理" })).toBeVisible();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Python|python/ })).toHaveAttribute(
      "href",
      "/toolchains/install?tool=python",
    );
    await userEvent.click(formControl(screen.getByRole("combobox", { name: "生态筛选" })));
    await userEvent.click(screen.getByRole("option", { name: "Rust" }));
    expect(screen.getByRole("link", { name: /Cargo|cargo/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Go 可运行/ })).not.toBeInTheDocument();

    const resultStatus = screen.getByRole("status", { name: "当前筛选结果" });
    expect(resultStatus).toHaveAttribute("aria-live", "polite");
    await userEvent.type(screen.getByRole("textbox", { name: "搜索工具、版本或路径" }), "cargo");
    expect(resultStatus).toHaveTextContent("显示 1 / 9 个工具");
  });
  it("shows a failed scan instead of treating it as a healthy empty system", async () => {
    mocks.scan.mockRejectedValueOnce(new Error("读取权限不足"));
    mount(<DiagnosticsPage />, "/toolchains/dev");
    expect(await screen.findByText("环境检测失败")).toBeInTheDocument();
    expect(screen.queryByText(/当前筛选范围内未发现已识别的问题/)).not.toBeInTheDocument();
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
    mount(<ToolManagementPage />, "/toolchains/install?tool=go");
    expect(await screen.findByText("WinGet 已登记 · 当前用户")).toBeInTheDocument();
    expect(mocks.installation).toHaveBeenCalledWith("go", "user");
    await userEvent.click(screen.getByRole("button", { name: "选择版本 1.2.3" }));
    expect(screen.queryByRole("button", { name: "安装版本" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "移除版本" }));
    expect(screen.getByRole("button", { name: "预览变更" })).toBeEnabled();
    expect(mocks.preview).not.toHaveBeenCalled();
    expect(mocks.start).not.toHaveBeenCalled();
    await userEvent.click(formControl(screen.getByRole("combobox", { name: "安装作用域" })));
    await userEvent.click(screen.getByRole("option", { name: "计算机 · 可能需要管理员权限" }));
    expect(await screen.findByText("计算机范围内未找到匹配的安装记录")).toBeInTheDocument();
    expect(screen.queryByText("WinGet 已登记 · 当前用户")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "移除版本" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "预览变更" })).toBeDisabled();
  });
  it("shows a failed installation query without claiming absence or allowing removal", async () => {
    mocks.installation.mockRejectedValue(new Error("软件源不可用"));
    mount(<ToolManagementPage />, "/toolchains/install?tool=go");
    expect(await screen.findByRole("alert")).toHaveTextContent("软件源不可用");
    expect(screen.getByText("检测到 · 核验失败")).toBeInTheDocument();
    expect(screen.queryByText(/范围内未找到匹配的安装记录/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "选择版本 1.2.3" }));
    await userEvent.click(screen.getByRole("button", { name: "移除版本" }));
    expect(screen.getByRole("button", { name: "预览变更" })).toBeDisabled();
    expect(mocks.preview).not.toHaveBeenCalled();
  });
  it("previews Go version and impact, does not execute cancellation, sends only the confirmed token", async () => {
    mount(<ToolManagementPage />, "/toolchains/install?tool=go");
    const input = await screen.findByLabelText("目标版本");
    await userEvent.type(input, "1.2.3");
    await userEvent.click(screen.getByRole("button", { name: "安装版本" }));
    await userEvent.click(screen.getByRole("button", { name: "预览变更" }));
    let dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("仅修改所选作用域")).toBeInTheDocument();
    expect(mocks.preview).toHaveBeenCalledWith({
      tool: "go",
      provider: "winget",
      operation: "install",
      version: "1.2.3",
      scope: "user",
    });
    expect(mocks.start).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    expect(mocks.start).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "预览变更" }));
    dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "确认执行" }));
    await waitFor(() => expect(mocks.start).toHaveBeenCalledWith("bound-plan"));
    await userEvent.click(screen.getByRole("button", { name: /操作记录/ }));
    expect(await within(screen.getByRole("dialog")).findByText("已执行，待验证")).toBeInTheDocument();
  });
  it("requires a new preview after a rejected plan", async () => {
    mocks.start.mockRejectedValueOnce(new Error("管理器文件或 PATH 已变化，请重新预览"));
    mount(<ToolManagementPage />, "/toolchains/install?tool=go");
    await userEvent.type(await screen.findByLabelText("目标版本"), "1.2.3");
    await userEvent.click(screen.getByRole("button", { name: "安装版本" }));
    await userEvent.click(screen.getByRole("button", { name: "预览变更" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "确认执行" }));
    expect(await screen.findByText(/管理器文件或 PATH 已变化/)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("does not enable Rust management when rustup is unavailable", async () => {
    mocks.scan.mockResolvedValueOnce({
      ...snapshot,
      tools: tools.map((t) => (t.id === "rustup" ? { ...t, status: "missing", instances: [] } : t)),
    });
    mount(<ToolManagementPage />, "/toolchains/install?tool=rustc");
    await userEvent.type(await screen.findByLabelText("目标版本或工具链"), "stable");
    expect(screen.getByRole("button", { name: "预览变更" })).toBeDisabled();
    expect(screen.getByRole("link", { name: "查看管理器安装" })).toHaveAttribute(
      "href",
      "/toolchains/install?tool=rustup",
    );
  });
});

describe("software sources and download diagnostics", () => {
  it("keeps Rust toolchain distribution separate from Cargo, and never auto-probes addresses", async () => {
    mount(<SourceDownloadsPage />, "/mirrors?ecosystem=rust");
    expect(await screen.findByRole("button", { name: /Cargo crates.io 索引/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Rust 工具链下载" })).toBeInTheDocument();
    expect(mocks.test).not.toHaveBeenCalled();
    expect(mocks.customSources).not.toHaveBeenCalled();
    expect(screen.getByRole("region", { name: "内置预设" })).toBeVisible();
    expect(screen.getByRole("region", { name: "我的镜像" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Go 模块代理/ })).not.toBeInTheDocument();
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
    mount(<SourceDownloadsPage />, "/mirrors?ecosystem=rust");
    await userEvent.click(await screen.findByRole("button", { name: "连接测试" }));
    await userEvent.click(await screen.findByRole("button", { name: "测试此地址" }));
    expect(await screen.findByText("访问被拒绝")).toBeInTheDocument();
    fireEvent.change(formControl(screen.getByLabelText("待测地址")), { target: { value: "https://other.example/" } });
    expect(screen.getByText(/此结果属于上方记录的历史测试地址/)).toBeInTheDocument();
    expect(mocks.test).toHaveBeenCalledTimes(1);
  });
  it("keeps a failed download-address test inside its dialog and clears it on close", async () => {
    mocks.test.mockRejectedValueOnce(new Error("DNS lookup failed"));
    mount(<SourceDownloadsPage />, "/mirrors?ecosystem=rust");
    await userEvent.click(await screen.findByRole("button", { name: "连接测试" }));
    const dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "测试此地址" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("DNS lookup failed");
    expect(screen.getAllByRole("alert")).toHaveLength(1);

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
  it("previews a single Go configuration layer and applies only after confirmation", async () => {
    mount(<SourceDownloadsPage />, "/mirrors?ecosystem=go");
    await userEvent.click(await screen.findByRole("radio", { name: /Go 官方/ }));
    await userEvent.click(screen.getByRole("button", { name: "预览变更" }));
    const dialog = await screen.findByRole("dialog");
    expect(mocks.configPreview).toHaveBeenCalledWith("go", "env", "https://proxy.golang.org,direct");
    expect(mocks.apply).not.toHaveBeenCalled();
    expect(within(dialog).getByText("GOPROXY")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "确认应用" }));
    await waitFor(() => expect(mocks.apply).toHaveBeenCalledWith("config-plan"));
  });

  it("selects a Rust mirror without writing or testing, and previews only its distribution address", async () => {
    mount(<SourceDownloadsPage />, "/mirrors?ecosystem=rust");
    await userEvent.click(await screen.findByRole("radio", { name: "RsProxy" }));
    expect(formControl(screen.getByLabelText("新地址"))).toHaveValue("https://rsproxy.cn");
    await userEvent.click(screen.getByRole("button", { name: "连接测试" }));
    expect(formControl(screen.getByLabelText("待测地址"))).toHaveValue(
      "https://rsproxy.cn/dist/channel-rust-stable.toml.sha256",
    );
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("link", { name: "RsProxy使用说明" })).toHaveAttribute("href", "https://rsproxy.cn/");
    expect(mocks.test).not.toHaveBeenCalled();
    expect(mocks.configPreview).not.toHaveBeenCalled();
    expect(mocks.apply).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "预览变更" }));
    await waitFor(() => expect(mocks.configPreview).toHaveBeenCalledWith("rustup", "env", "https://rsproxy.cn"));
    expect(mocks.apply).not.toHaveBeenCalled();
  });

  it("uses arrow keys to select a mirror preset", async () => {
    mount(<SourceDownloadsPage />, "/mirrors?ecosystem=rust");
    const official = await screen.findByRole("radio", { name: /Rust 官方/ });
    official.focus();

    await userEvent.keyboard("{ArrowRight}");

    const rsproxy = screen.getByRole("radio", { name: "RsProxy" });
    expect(rsproxy).toHaveFocus();
    await waitFor(() => {
      expect(rsproxy).toHaveAttribute("aria-checked", "true");
      expect(formControl(screen.getByLabelText("新地址"))).toHaveValue("https://rsproxy.cn");
    });

    const tuna = screen.getByRole("radio", { name: "清华 TUNA" });
    await userEvent.keyboard("{ArrowRight}");
    expect(tuna).toHaveFocus();
    expect(tuna).toHaveAttribute("aria-checked", "true");

    const custom = screen.getByRole("radio", { name: "自定义地址" });
    await userEvent.keyboard("{ArrowRight}");
    expect(custom).toHaveFocus();
    expect(custom).toHaveAttribute("aria-checked", "true");
    await userEvent.keyboard("{ArrowRight}");
    expect(custom).toHaveFocus();
    expect(custom).toHaveAttribute("aria-checked", "true");

    await userEvent.keyboard("{Home}");
    expect(official).toHaveFocus();
    expect(official).toHaveAttribute("aria-checked", "true");
    await userEvent.keyboard("{End}");
    expect(custom).toHaveFocus();
    expect(custom).toHaveAttribute("aria-checked", "true");

    await userEvent.keyboard("{Control>}{ArrowLeft}{/Control}");
    expect(tuna).toHaveFocus();
    expect(custom).toHaveAttribute("aria-checked", "true");
    expect(formControl(screen.getByLabelText("新地址"))).toHaveValue("https://static.rust-lang.org");
    expect(mocks.configPreview).not.toHaveBeenCalled();
    expect(mocks.apply).not.toHaveBeenCalled();
  });

  it("switches edited preset URLs to custom without discarding the user's address", async () => {
    mount(<SourceDownloadsPage />, "/mirrors?ecosystem=go");
    await userEvent.click(await screen.findByRole("radio", { name: "Goproxy.cn" }));
    fireEvent.change(formControl(screen.getByLabelText("新地址")), {
      target: { value: "https://company.example/go,direct" },
    });
    expect(screen.getByRole("radio", { name: "自定义地址" })).toBeChecked();
    expect(formControl(screen.getByLabelText("新地址"))).toHaveValue("https://company.example/go,direct");
    expect(screen.queryByRole("link", { name: "Goproxy.cn使用说明" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "预览变更" }));
    await waitFor(() =>
      expect(mocks.configPreview).toHaveBeenCalledWith("go", "env", "https://company.example/go,direct"),
    );
  });

  it("uses a file replacement for Cargo and does not reuse a Rust distribution draft", async () => {
    mount(<SourceDownloadsPage />, "/mirrors?ecosystem=rust");
    await userEvent.click(await screen.findByRole("radio", { name: "RsProxy" }));
    await userEvent.click(screen.getByRole("button", { name: /Cargo crates.io 索引/ }));
    expect(formControl(screen.getByLabelText("新地址"))).toHaveValue("");
    await userEvent.click(screen.getByRole("radio", { name: "RsProxy" }));
    expect(formControl(screen.getByLabelText("新地址"))).toHaveValue("sparse+https://rsproxy.cn/index/");
    await userEvent.click(screen.getByRole("button", { name: "连接测试" }));
    expect(formControl(screen.getByLabelText("待测地址"))).toHaveValue("https://rsproxy.cn/index/config.json");
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "预览变更" }));
    await waitFor(() =>
      expect(mocks.configPreview).toHaveBeenCalledWith("cargo", "file", "sparse+https://rsproxy.cn/index/"),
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
    const view = mount(<SourceDownloadsPage />, "/mirrors?ecosystem=go");
    await userEvent.click(await screen.findByRole("button", { name: "载入我的镜像" }));
    await userEvent.click(await screen.findByRole("button", { name: "新增镜像" }));
    expect(formControl(screen.getByLabelText("测试地址（可选）"))).toHaveValue("");
    fireEvent.change(formControl(screen.getByLabelText("镜像名称")), { target: { value: saved.name } });
    fireEvent.change(formControl(screen.getByLabelText("镜像地址")), { target: { value: saved.value } });
    fireEvent.change(formControl(screen.getByLabelText("备注（可选）")), { target: { value: saved.note } });
    await userEvent.click(screen.getByRole("button", { name: "保存镜像" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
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
    mount(<SourceDownloadsPage />, "/mirrors?ecosystem=go");
    await userEvent.click(await screen.findByRole("button", { name: "载入我的镜像" }));
    await userEvent.click(await screen.findByRole("button", { name: "选择镜像 公司 Go" }));
    expect(formControl(screen.getByLabelText("新地址"))).toHaveValue(saved.value);
    expect(mocks.configPreview).not.toHaveBeenCalled();
    expect(mocks.apply).not.toHaveBeenCalled();
    expect(mocks.test).not.toHaveBeenCalled();
  });
  it("preserves a draft after a rejected concurrent edit and supports refresh", async () => {
    mocks.customSources.mockResolvedValue([saved]);
    mocks.saveCustom.mockRejectedValue(new Error("镜像记录已变化，请刷新后重新编辑"));
    mount(<SourceDownloadsPage />, "/mirrors?ecosystem=go");
    await userEvent.click(await screen.findByRole("button", { name: "载入我的镜像" }));
    await userEvent.click(await screen.findByRole("button", { name: "编辑 公司 Go" }));
    fireEvent.change(formControl(screen.getByLabelText("镜像名称")), { target: { value: "公司新源" } });
    await userEvent.click(screen.getByRole("button", { name: "保存镜像" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("镜像记录已变化");
    expect(formControl(screen.getByLabelText("镜像名称"))).toHaveValue("公司新源");
    expect(mocks.saveCustom).toHaveBeenCalledWith(expect.objectContaining({ id: saved.id, expectedRevision: 1 }));
    await userEvent.click(screen.getByRole("button", { name: "取消" }));
    await userEvent.click(screen.getByRole("button", { name: "刷新镜像" }));
    expect(mocks.apply).not.toHaveBeenCalled();
  });
  it("shows deletion impact and only deletes the named record after confirmation", async () => {
    let rows = [saved];
    mocks.customSources.mockImplementation(async () => rows);
    mocks.deleteCustom.mockImplementation(async () => {
      rows = [];
    });
    mount(<SourceDownloadsPage />, "/mirrors?ecosystem=go");
    await userEvent.click(await screen.findByRole("button", { name: "载入我的镜像" }));
    await userEvent.click(await screen.findByRole("button", { name: "删除 公司 Go" }));
    expect(within(screen.getByRole("dialog")).getByText(/不修改工具当前配置/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(mocks.deleteCustom).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "删除 公司 Go" }));
    await userEvent.click(screen.getByRole("button", { name: "确认删除" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "删除 公司 Go" })).not.toBeInTheDocument());
    expect(mocks.deleteCustom).toHaveBeenCalledWith(saved.id, 1);
    expect(mocks.apply).not.toHaveBeenCalled();
  });
  it("does not expose failed library reads as an empty editable library", async () => {
    mocks.customSources.mockRejectedValue(new Error("镜像库格式无效"));
    mount(<SourceDownloadsPage />, "/mirrors?ecosystem=go");
    await userEvent.click(await screen.findByRole("button", { name: "载入我的镜像" }));
    expect(await screen.findByText("镜像库读取失败")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "新增镜像" })).toBeDisabled();
    expect(screen.queryByText("尚未保存此工具的镜像。")).not.toBeInTheDocument();
  });
});

describe("compact diagnostics and management", () => {
  it("expands runtime and PATH evidence while keeping tools and issues visible", async () => {
    mocks.scan.mockResolvedValue({
      ...snapshot,
      facts: [{ toolId: "go", label: "Go 环境证据", value: "GOPATH=C:\\go", status: "observed" }],
      pathEntries: [{ index: 0, path: "C:\\go\\bin", exists: true, duplicate: false }],
    });
    mount(<DiagnosticsPage />, "/toolchains/dev");
    await screen.findByRole("region", { name: /工具状态/ });
    expect(screen.getByText("Go 环境证据")).not.toBeVisible();
    await userEvent.click(screen.getByText("运行时证据 · 1"));
    expect(screen.getByText("Go 环境证据")).toBeVisible();
    await userEvent.click(screen.getByText("PATH · 1"));
    expect(screen.getByText("C:\\go\\bin")).toBeVisible();
    const pathRegion = screen.getByRole("region", { name: "当前应用进程 PATH 目录" });
    expect(pathRegion).toHaveAttribute("tabindex", "0");
    expect(pathRegion).toHaveAccessibleDescription(/只读列出当前应用进程 PATH/);
    expect(within(pathRegion).getByRole("list")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "需要处理" })).toBeVisible();
    expect(screen.getByRole("link", { name: /Go 可运行/ })).toHaveAttribute("href", "/toolchains/install?tool=go");
    expect(mocks.preview).not.toHaveBeenCalled();
  });
  it("explains an empty PATH list without adding a keyboard stop", async () => {
    mocks.scan.mockResolvedValue({ ...snapshot, pathEntries: [] });
    mount(<DiagnosticsPage />, "/toolchains/dev");

    await screen.findByRole("region", { name: /工具状态/ });
    await userEvent.click(screen.getByText("PATH · 0"));

    expect(screen.getByText("当前进程 PATH 中没有目录条目。")).toBeVisible();
    expect(screen.getByRole("region", { name: "当前应用进程 PATH 目录" })).not.toHaveAttribute("tabindex");
  });
  it("lists available versions before choosing an action and never executes a query", async () => {
    mocks.versions.mockResolvedValue("1.2.3\n1.2.2");
    mount(<ToolManagementPage />, "/toolchains/install?tool=go");
    await userEvent.click(await screen.findByRole("button", { name: "查询可用版本" }));
    expect(await screen.findByRole("button", { name: "选择版本 1.2.2" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "版本操作" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "选择版本 1.2.2" }));
    expect(screen.getByRole("button", { name: "安装版本" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "移除版本" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "预览变更" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "安装版本" }));
    await userEvent.click(screen.getByRole("button", { name: "查看版本查询原始输出" }));
    expect(within(await screen.findByRole("dialog")).getByText(/1.2.3\s+1.2.2/)).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: "选择版本 1.2.2" })).toHaveAttribute("aria-pressed", "true");
    expect(mocks.versions).toHaveBeenCalledWith("go", "winget");
    expect(mocks.preview).not.toHaveBeenCalled();
    expect(mocks.start).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "预览变更" }));
    expect(mocks.preview).toHaveBeenCalledWith(expect.objectContaining({ version: "1.2.2", operation: "install" }));
  });
  it("announces tool search results and explains an empty filtered list", async () => {
    mount(<ToolManagementPage />, "/toolchains/install");
    const resultStatus = await screen.findByRole("status", { name: "匹配工具数" });
    expect(resultStatus).toHaveTextContent("显示 9 / 9 个工具");

    await userEvent.type(screen.getByRole("textbox", { name: "搜索工具、版本或路径" }), "no-such-tool");

    expect(resultStatus).toHaveTextContent("显示 0 / 9 个工具");
    expect(screen.getByText("没有匹配的工具，请调整生态筛选或搜索内容。")).toBeInTheDocument();
    expect(screen.getByText("调整筛选条件后即可查看匹配工具的安装实例与可用操作。")).toBeInTheDocument();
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
    mount(<ToolManagementPage />, "/toolchains/install");

    await userEvent.click(await screen.findByRole("button", { name: /操作记录/ }));
    const dialog = await screen.findByRole("dialog", { name: "管理操作记录" });
    const stop = within(dialog).getByRole("button", { name: "停止本次命令" });
    await userEvent.click(stop);

    expect(mocks.cancel).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole("button", { name: "正在请求停止…" })).toBeDisabled();
    expect(within(dialog).getByRole("status")).toHaveTextContent("正在请求停止 go 命令");
    finishCancel();
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "停止本次命令" })).toBeEnabled());
  });
  it("uses only the selected manager installation evidence and clears selection on manager changes", async () => {
    mocks.scan.mockResolvedValueOnce({
      ...snapshot,
      facts: [
        { toolId: "fnm", label: "fnm 已安装版本", value: "* v22.1.0 default\nv20.1.0", status: "observed" },
        { toolId: "nvm", label: "nvm 已安装版本", value: "18.1.0", status: "observed" },
      ],
    });
    mount(<ToolManagementPage />, "/toolchains/install?tool=node");
    await userEvent.click(await screen.findByRole("button", { name: "选择版本 20.1.0" }));
    expect(screen.queryByRole("button", { name: "选择版本 18.1.0" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "设置默认" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "移除版本" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "安装版本" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "移除版本" }));
    await userEvent.click(screen.getByRole("button", { name: "预览变更" }));
    expect(mocks.preview).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "fnm", version: "20.1.0", operation: "uninstall" }),
    );
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "取消" }));
    await userEvent.click(formControl(screen.getByRole("combobox", { name: "管理器" })));
    await userEvent.click(screen.getByRole("option", { name: "nvm-windows" }));
    expect(screen.queryByRole("group", { name: "版本操作" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "预览变更" })).toBeDisabled();
  });
  it("opens installation evidence in a dialog and selects only visible filtered tools", async () => {
    mount(<ToolManagementPage />, "/toolchains/install?tool=go");
    await userEvent.click(await screen.findByRole("button", { name: /安装实例与检测证据/ }));
    expect(within(await screen.findByRole("dialog")).getByText(/管理来源线索/)).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(formControl(screen.getByRole("combobox", { name: "生态筛选" })));
    await userEvent.click(screen.getByRole("option", { name: "Rust" }));
    expect(screen.queryByRole("heading", { name: "Go" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Rust" })).toBeInTheDocument();
    expect(mocks.start).not.toHaveBeenCalled();
  });
});

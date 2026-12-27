import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import ScenariosPage from "@/pages/ScenariosPage";
import { ConfirmProvider } from "@/components/layout/ConfirmProvider";
import { appendScenarioHistory, readScenarioHistory } from "@/components/scenarios/scenario-format";
import { STATE_COPY } from "@/lib/state-copy";
import type { EnvironmentScene, ScenePreview, SceneRun } from "@/lib/environment-scenes";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
  preview: vi.fn(),
  apply: vi.fn(),
  run: vi.fn(),
  triggerStatus: vi.fn(),
  ssidOptions: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock("@/lib/environment-scenes", () => ({
  sceneApi: mocks,
  wifiTriggerApi: { status: mocks.triggerStatus },
  wifiSsidApi: { options: mocks.ssidOptions },
}));
vi.mock("@/lib/toast", () => ({ toast: mocks.toast }));
vi.mock("@/lib/tauri-commands", () => ({
  loadEnvConfig: async () => ({
    managers: [
      { manager: "sdk", label: "SDK", profiles: [{ profile_id: "office", name: "公司配置" }] },
      { manager: "npm", label: "npm", profiles: [{ profile_id: "mirror", name: "npmmirror" }] },
    ],
  }),
  loadProxyConfig: async () => ({
    server_profiles: [{ profile_id: "lab", name: "实验室", server: "10.0.0.8:8080" }],
    bypass_profiles: [{ profile_id: "local", name: "内网", entries: [], bypass_display: "*.local" }],
  }),
  loadNetworkConfig: async () => ({
    profiles: [
      {
        profile_id: "static",
        name: "静态办公",
        mode: "static",
        ip: "192.168.50.20",
        mask: "255.255.255.0",
        gateway: "192.168.50.1",
        dns_display: "223.5.5.5",
      },
    ],
  }),
  listNetworkInterfaces: async () => ["Ethernet"],
  getLlmRegistry: async () => ({
    active: "deepseek",
    services: {
      deepseek: {
        label: "DeepSeek 官方",
        base_url: "https://api.deepseek.com/v1",
        api_key: "",
        model: "deepseek-flash",
      },
      openai: { label: "OpenAI", base_url: "https://api.openai.com/v1", api_key: "", model: "gpt-4o-mini" },
    },
  }),
  getImageGenServices: async () => ({
    active: "img_main",
    services: [{ id: "img_main", label: "主生图服务", model: "gpt-image-2", base_url: "https://api.openai.com/v1" }],
  }),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: () => {
    throw new Error("Native calls forbidden");
  },
}));

const work: EnvironmentScene = {
  id: "workbench-work",
  name: "工作模式",
  environment: [
    { manager: "sdk", profile_id: "office" },
    { manager: "npm", profile_id: "mirror" },
  ],
  mirrors: [{ source: "npm", scope: "file", value: "https://registry.npmmirror.com/" }],
  proxy: { enabled: true, server_profile_id: "lab", bypass_profile_ids: ["local"], bypass_local: false },
  setup_script: null,
  network: { profile_id: "static", interface: "Ethernet" },
};
const home: EnvironmentScene = {
  id: "workbench-home",
  name: "局域模式",
  environment: [],
  mirrors: [],
  proxy: null,
  network: null,
};
const preview: ScenePreview = {
  token: "preview-token",
  name: "局域模式",
  expires_in_seconds: 120,
  one_click_ready: false,
  items: [
    { label: "用户环境变量", before: "已捕获用户配置与进程值快照", after: "NPM_CONFIG_REGISTRY：registry.npmjs.org" },
    { label: "npm 软件源 · 用户配置文件", before: "registry.npmmirror.com", after: "registry.npmjs.org" },
    { label: "Windows 用户系统代理", before: "手动代理开启；服务器 127.0.0.1:7890", after: "手动代理关闭" },
    { label: "网卡 Ethernet（最后执行）", before: "自动获取；IP 192.168.50.10", after: "静态；IP 192.168.50.20" },
  ],
};

let stored: EnvironmentScene[] = [];
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  stored = [work, home];
  mocks.list.mockImplementation(async () => ({ scenes: stored }));
  mocks.save.mockImplementation(async (scene: EnvironmentScene) => {
    stored = stored.some((item) => item.id === scene.id)
      ? stored.map((item) => (item.id === scene.id ? scene : item))
      : [...stored, scene];
  });
  mocks.remove.mockImplementation(async (id: string) => {
    stored = stored.filter((item) => item.id !== id);
  });
  mocks.preview.mockResolvedValue(preview);
  mocks.apply.mockResolvedValue({
    success: true,
    steps: [{ label: "用户环境变量", status: "applied", message: "已设置 2 个变量" }],
  });
  mocks.run.mockResolvedValue(null);
  mocks.triggerStatus.mockResolvedValue({
    available: true,
    message: null,
    connected: false,
    ssid: null,
    last: null,
  });
  mocks.ssidOptions.mockResolvedValue({
    saved: [],
    visible: [],
    saved_error: null,
    visible_error: null,
  });
});
afterEach(cleanup);
function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <ConfirmProvider>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <ScenariosPage />
        </MemoryRouter>
      </QueryClientProvider>
    </ConfirmProvider>,
  );
  return { client };
}
function succeededWorkRun(): SceneRun {
  const finished = Date.now() - 60_000;
  return {
    scene_id: work.id,
    name: work.name,
    state: "succeeded",
    started_at_ms: finished - 2000,
    finished_at_ms: finished,
    steps: [],
    warning: null,
  };
}

it("shows the shared unconfigured copy and only the new card when no scene exists", async () => {
  stored = [];
  renderAt("/scenarios");
  expect(await screen.findByText(STATE_COPY.unconfigured.title)).toBeInTheDocument();
  expect(screen.getByText(STATE_COPY.unconfigured.description!)).toBeInTheDocument();
  expect(screen.getByText(STATE_COPY.unconfigured.quote)).toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: "新建情景" })).toHaveLength(1);
  await userEvent.click(screen.getByRole("button", { name: "新建情景" }));
  expect(await screen.findByLabelText("情景名称")).toBeEnabled();
  expect(screen.getByRole("heading", { name: "新建情景" })).toBeInTheDocument();
});

it("creates a scene in the editor and returns to the list after saving", async () => {
  stored = [];
  const { client } = renderAt("/scenarios");
  const invalidate = vi.spyOn(client, "invalidateQueries");
  await userEvent.click(await screen.findByRole("button", { name: "新建情景" }));
  const name = await screen.findByLabelText("情景名称");
  await waitFor(() => expect(name).toBeEnabled());
  await userEvent.type(name, "离线调试");
  await userEvent.click(screen.getByRole("combobox", { name: "环境 · SDK" }));
  await userEvent.click(screen.getByRole("option", { name: "公司配置" }));
  await userEvent.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() =>
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({
        id: expect.any(String),
        name: "离线调试",
        environment: [{ manager: "sdk", profile_id: "office" }],
      }),
    ),
  );
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["environment-scenes"] });
  expect(await screen.findByRole("button", { name: "编辑 离线调试" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "情景模式" })).toBeInTheDocument();
});

it("previews a card switch, groups changes, and only applies the confirmed token", async () => {
  mocks.run.mockResolvedValue(succeededWorkRun());
  renderAt("/scenarios");
  await userEvent.click(await screen.findByRole("button", { name: "切换到局域模式" }));
  const dialog = await screen.findByRole("dialog", { name: "切换到 局域模式" });
  expect(mocks.preview).toHaveBeenCalledWith(home);
  expect(mocks.apply).not.toHaveBeenCalled();
  for (const title of ["环境变量", "镜像源", "代理", "IP · DNS"]) {
    expect(within(dialog).getByRole("heading", { name: title })).toBeInTheDocument();
  }
  expect(within(dialog).getByText("registry.npmmirror.com")).toBeInTheDocument();
  expect(within(dialog).getByText("registry.npmjs.org")).toBeInTheDocument();
  await userEvent.click(within(dialog).getByRole("button", { name: "取消" }));
  expect(mocks.apply).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  await userEvent.click(screen.getByRole("button", { name: "切换到局域模式" }));
  const retryDialog = await screen.findByRole("dialog", { name: "切换到 局域模式" });
  await userEvent.click(within(retryDialog).getByRole("button", { name: "应用并记住" }));
  await waitFor(() => expect(mocks.apply).toHaveBeenCalledExactlyOnceWith("preview-token", true));
  await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("局域模式 · 切换完成"));
  expect(readScenarioHistory()[0]).toMatchObject({ from: "工作模式", to: "局域模式", state: "succeeded" });
});

it("applies only this time when choosing the one-off action", async () => {
  renderAt("/scenarios");
  await userEvent.click(await screen.findByRole("button", { name: "切换到局域模式" }));
  const dialog = await screen.findByRole("dialog", { name: "切换到 局域模式" });
  await userEvent.click(within(dialog).getByRole("button", { name: "仅应用本次" }));
  await waitFor(() => expect(mocks.apply).toHaveBeenCalledExactlyOnceWith("preview-token", false));
});

it("directly applies an approved target after a fresh preflight", async () => {
  mocks.preview.mockResolvedValue({ ...preview, token: "approved-token", one_click_ready: true });
  renderAt("/scenarios");
  await userEvent.click(await screen.findByRole("button", { name: "切换到局域模式" }));
  await waitFor(() => expect(mocks.apply).toHaveBeenCalledExactlyOnceWith("approved-token", false));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("shows the backend current scene, its four details, and the switch records", async () => {
  const run = succeededWorkRun();
  mocks.run.mockResolvedValue(run);
  appendScenarioHistory({
    id: "local-run",
    at: (run.finished_at_ms ?? Date.now()) - 1000,
    from: "局域模式",
    to: "工作模式",
    sceneId: work.id,
    state: "succeeded",
  });
  renderAt("/scenarios");
  expect(await screen.findByText("当前情景")).toBeInTheDocument();
  expect(screen.getByText("已生效")).toBeInTheDocument();
  expect(screen.getByText(/由 局域模式 切换/)).toBeInTheDocument();
  for (const chip of ["环境变量 2", "镜像源 1", "代理 10.0.0.8:8080", "IP · DNS 192.168.50.20"]) {
    expect(screen.getByText(chip)).toBeInTheDocument();
  }
  expect(screen.getByRole("button", { name: "编辑 工作模式" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "切换到工作模式" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "切换到局域模式" })).toBeEnabled();
  const details = screen.getByRole("region", { name: "工作模式 · 明细" });
  for (const title of ["环境变量", "镜像源", "代理", "IP · DNS"]) {
    expect(within(details).getByRole("heading", { name: title })).toBeInTheDocument();
  }
  expect(within(details).getByText("公司配置")).toBeInTheDocument();
  expect(within(details).getByText("https://registry.npmmirror.com/")).toBeInTheDocument();
  expect(within(details).getAllByText("10.0.0.8:8080").length).toBeGreaterThan(0);
  expect(within(details).getAllByText(/192\.168\.50\.20/).length).toBeGreaterThan(0);
  const records = screen.getByRole("region", { name: "切换记录" });
  expect(within(records).getByText(/局域模式 → 工作模式/)).toBeInTheDocument();
  expect(within(records).getByText("成功")).toBeInTheDocument();
  expect(screen.getByText("5 项")).toBeInTheDocument();
});

it("treats a failed last run as not current", async () => {
  mocks.run.mockResolvedValue({
    scene_id: work.id,
    name: work.name,
    state: "failed",
    started_at_ms: Date.now() - 3000,
    finished_at_ms: Date.now() - 1000,
    steps: [{ label: "网络", status: "failed", message: "mock DNS failed" }],
    warning: null,
  });
  renderAt("/scenarios");
  expect(await screen.findByText("未生效")).toBeInTheDocument();
  expect(screen.queryByText("已生效")).not.toBeInTheDocument();
  const records = screen.getByRole("region", { name: "切换记录" });
  expect(within(records).getByText("失败")).toBeInTheDocument();
});

it("opens the editor for a saved scene and returns with the breadcrumb", async () => {
  mocks.run.mockResolvedValue(succeededWorkRun());
  renderAt("/scenarios/workbench-work/edit");
  const name = await screen.findByLabelText("情景名称");
  await waitFor(() => expect(name).toHaveValue("工作模式"));
  expect(screen.getByRole("heading", { name: "工作模式" })).toBeInTheDocument();
  expect(await screen.findByText("当前")).toBeInTheDocument();
  for (const title of ["环境变量", "镜像源", "代理", "IP / DNS"]) {
    await userEvent.click(screen.getByRole("tab", { name: new RegExp(title.replace("/", "\\/")) }));
    expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
  }
  await userEvent.click(screen.getByRole("tab", { name: /环境变量/ }));
  await userEvent.click(screen.getByRole("button", { name: "下一步" }));
  expect(await screen.findByRole("heading", { name: "镜像源" })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "上一步" }));
  expect(await screen.findByRole("heading", { name: "环境变量" })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("link", { name: "情景模式" }));
  expect(await screen.findByRole("heading", { name: "情景模式" })).toBeInTheDocument();
  expect(screen.getByText("当前情景")).toBeInTheDocument();
});

it("asks before deleting a saved scene and returns to the list after removal", async () => {
  renderAt("/scenarios/workbench-work/edit");
  await waitFor(() => expect(screen.getByLabelText("情景名称")).toHaveValue("工作模式"));
  await userEvent.click(screen.getByRole("button", { name: "删除" }));
  await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "取消" }));
  expect(mocks.remove).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "删除" }));
  await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "确认删除" }));
  await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith("workbench-work"));
  expect(await screen.findByRole("heading", { name: "情景模式" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "编辑 工作模式" })).not.toBeInTheDocument();
});

it("keeps a failed switch visible and records it without marking a current scene", async () => {
  mocks.apply.mockResolvedValue({
    success: false,
    steps: [{ label: "网络", status: "failed", message: "mock DNS failed" }],
  });
  renderAt("/scenarios");
  await userEvent.click(await screen.findByRole("button", { name: "切换到局域模式" }));
  const dialog = await screen.findByRole("dialog", { name: "切换到 局域模式" });
  await userEvent.click(within(dialog).getByRole("button", { name: "仅应用本次" }));
  expect(await screen.findByText("局域模式 · 未完整切换")).toBeInTheDocument();
  expect(screen.getByText("网络：mock DNS failed")).toBeInTheDocument();
  expect(screen.queryByText("已生效")).not.toBeInTheDocument();
});

it("edits WiFi triggers with SSID set operators on connection", async () => {
  renderAt("/scenarios/workbench-work/edit");
  await waitFor(() => expect(screen.getByLabelText("情景名称")).toHaveValue("工作模式"));
  await userEvent.click(screen.getByRole("tab", { name: /自动触发/ }));
  expect(screen.getByRole("heading", { name: "自动触发" })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "添加触发器" }));
  expect(screen.queryByRole("combobox", { name: /触发器的动作/ })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("combobox", { name: "连上 WiFi 且第 1 个触发器的 SSID 条件" }));
  await userEvent.click(screen.getByRole("option", { name: "不属于" }));
  await userEvent.type(screen.getByLabelText("第 1 个触发器的 SSID 1"), "Office");
  await userEvent.click(screen.getByRole("button", { name: "添加 SSID" }));
  await userEvent.type(screen.getByLabelText("第 1 个触发器的 SSID 2"), "Lab");
  await userEvent.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() =>
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({
        id: work.id,
        triggers: [{ enabled: true, operator: "not_in", ssids: ["Office", "Lab"] }],
      }),
    ),
  );
  expect(await screen.findByRole("button", { name: "编辑 工作模式" })).toBeInTheDocument();
});

it("blocks saving a trigger with an empty SSID and explains why", async () => {
  renderAt("/scenarios/workbench-work/edit");
  await waitFor(() => expect(screen.getByLabelText("情景名称")).toHaveValue("工作模式"));
  await userEvent.click(screen.getByRole("tab", { name: /自动触发/ }));
  await userEvent.click(screen.getByRole("button", { name: "添加触发器" }));
  expect(screen.getByRole("button", { name: "保存" })).toBeDisabled();
  expect(screen.getByRole("alert")).toHaveTextContent(/SSID 须为 1–32 字节/);
  await userEvent.type(screen.getByLabelText("第 1 个触发器的 SSID 1"), "Office");
  expect(screen.getByRole("button", { name: "保存" })).toBeEnabled();
});

it("lists saved and nearby SSIDs in the SSID dropdown and selects one", async () => {
  mocks.ssidOptions.mockResolvedValue({
    saved: ["Office", "Lab", "Cafe"],
    visible: ["Office", "Lobby", "Guest"],
    saved_error: null,
    visible_error: null,
  });
  renderAt("/scenarios/workbench-work/edit");
  await waitFor(() => expect(screen.getByLabelText("情景名称")).toHaveValue("工作模式"));
  await userEvent.click(screen.getByRole("tab", { name: /自动触发/ }));
  await userEvent.click(screen.getByRole("button", { name: "添加触发器" }));
  expect(await screen.findByText(/已保存 3 个，附近 3 个/)).toBeInTheDocument();
  const input = screen.getByRole("combobox", { name: "第 1 个触发器的 SSID 1" });
  await userEvent.click(input);
  expect(await screen.findByText("已保存")).toBeInTheDocument();
  expect(screen.getByText("附近可搜索")).toBeInTheDocument();
  expect(screen.getByRole("option", { name: "Lab" })).toBeInTheDocument();
  expect(screen.getByRole("option", { name: "Lobby" })).toBeInTheDocument();
  expect(screen.getAllByRole("option", { name: "Office" })).toHaveLength(1);
  await userEvent.click(screen.getByRole("option", { name: "Lobby" }));
  await waitFor(() => expect(input).toHaveValue("Lobby"));
  expect(screen.getByRole("button", { name: "保存" })).toBeEnabled();
});

it("explains the location permission needed for nearby SSIDs and keeps manual input working", async () => {
  mocks.ssidOptions.mockResolvedValue({
    saved: ["Office"],
    visible: [],
    saved_error: null,
    visible_error: "读取附近的 WiFi 需要开启 Windows 的定位服务（设置 → 隐私和安全性 → 位置）",
  });
  renderAt("/scenarios/workbench-work/edit");
  await waitFor(() => expect(screen.getByLabelText("情景名称")).toHaveValue("工作模式"));
  await userEvent.click(screen.getByRole("tab", { name: /自动触发/ }));
  await userEvent.click(screen.getByRole("button", { name: "添加触发器" }));
  expect(await screen.findByText(/附近的 WiFi：.*定位服务/)).toBeInTheDocument();
  expect(screen.getByText(/已保存 1 个，附近 0 个/)).toBeInTheDocument();
  await userEvent.type(screen.getByRole("combobox", { name: "第 1 个触发器的 SSID 1" }), "ManualNet");
  expect(screen.getByRole("button", { name: "保存" })).toBeEnabled();
});

it("shows WiFi trigger availability, current SSID, and the latest automatic attempt", async () => {
  stored = [
    {
      ...work,
      triggers: [{ enabled: true, operator: "equals", ssids: ["Office"] }],
    },
    home,
  ];
  mocks.run.mockResolvedValue(succeededWorkRun());
  mocks.triggerStatus.mockResolvedValue({
    available: true,
    message: null,
    connected: true,
    ssid: "Office",
    last: {
      at_ms: Date.now(),
      ssid: "Office",
      scene_id: work.id,
      scene_name: work.name,
      outcome: "applied",
      message: "已自动切换到「工作模式」",
    },
  });
  renderAt("/scenarios");
  expect(await screen.findByRole("heading", { name: "WiFi 触发器" })).toBeInTheDocument();
  const card = screen.getByRole("region", { name: "WiFi 触发器" });
  expect(within(card).getByText("监听中")).toBeInTheDocument();
  expect(within(card).getByText("1 条已启用")).toBeInTheDocument();
  expect(within(card).getByText("当前：已连接 Office")).toBeInTheDocument();
  expect(within(card).getByText(/连接 WiFi · Office/)).toBeInTheDocument();
  expect(within(card).getByText("已自动切换")).toBeInTheDocument();
  expect(within(card).getByText(/已自动切换到「工作模式」/)).toBeInTheDocument();
});

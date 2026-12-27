// 验收测试（黑盒）：环境场景「代理步骤同步环境变量」契约（rev 2）。
// 条款映射：AC-10（ScenarioEditor 开关与保存）、AC-11（scenario-format 文案与预览对话框脱敏）。
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import ScenarioEditor from "@/components/scenarios/ScenarioEditor";
import ScenarioSwitchDialog from "@/components/scenarios/ScenarioSwitchDialog";
import {
  buildScenarioDetails,
  proxyCardValue,
  scenarioCardRows,
  scenarioChips,
} from "@/components/scenarios/scenario-format";
import { ConfirmProvider } from "@/components/layout/ConfirmProvider";
import type { EnvironmentScene, ScenePreview } from "@/lib/environment-scenes";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
  run: vi.fn(),
  preview: vi.fn(),
  apply: vi.fn(),
}));
vi.mock("@/lib/environment-scenes", () => ({
  sceneApi: mocks,
  wifiTriggerApi: { status: vi.fn() },
  wifiSsidApi: { options: vi.fn() },
}));
vi.mock("@/lib/tauri-commands", () => ({
  loadEnvConfig: async () => ({
    managers: [{ manager: "mock", label: "Mock env", profiles: [{ profile_id: "p", name: "Mock profile" }] }],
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
  getLlmRegistry: async () => ({ active: "", services: {} }),
  getImageGenServices: async () => ({ active: "", services: [] }),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: () => {
    throw new Error("Native invocation forbidden");
  },
}));

const baseScene: EnvironmentScene = {
  id: "mock-scene",
  name: "Mock 场景",
  environment: [{ manager: "mock", profile_id: "p" }],
  mirrors: [],
  proxy: null,
  network: null,
  triggers: [],
};

const configs = {
  managers: [{ manager: "mock", label: "Mock env", profiles: [{ profile_id: "p", name: "Mock profile" }] }],
  proxy: {
    use_setup_script: null,
    setup_script_url: null,
    default_server_profile: "lab",
    default_bypass_profiles: [],
    bypass_local: false,
    server_profiles: [{ profile_id: "lab", name: "实验室", server: "10.0.0.8:8080" }],
    bypass_profiles: [{ profile_id: "local", name: "内网", entries: [], bypass_display: "*.local" }],
  },
  network: null,
};

function renderEditor(scene: EnvironmentScene = baseScene) {
  mocks.list.mockResolvedValue({ scenes: [scene] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <ConfirmProvider>
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ScenarioEditor variant="dialog" mode={{ id: scene.id, name: scene.name }} />
        </MemoryRouter>
      </QueryClientProvider>
    </ConfirmProvider>,
  );
}

async function openProxyTab() {
  const env = await screen.findByRole("combobox", { name: "环境 · Mock env" });
  await waitFor(() => expect(env).toBeEnabled());
  await userEvent.click(screen.getByRole("tab", { name: /代理/ }));
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.list.mockResolvedValue({ scenes: [baseScene] });
  mocks.save.mockResolvedValue(undefined);
  mocks.remove.mockResolvedValue(undefined);
  mocks.run.mockResolvedValue(null);
  mocks.preview.mockResolvedValue(null);
  mocks.apply.mockResolvedValue(null);
});
afterEach(cleanup);

describe("AC-10 ScenarioEditor 同步到环境变量开关", () => {
  it("AC-10 启用与关闭两种手动代理模式都展示默认关闭的开关和生效时机提示", async () => {
    renderEditor();
    await openProxyTab();

    await userEvent.click(screen.getByRole("combobox", { name: "手动代理" }));
    await userEvent.click(screen.getByRole("option", { name: "启用指定配置" }));
    const enabledToggle = await screen.findByRole("checkbox", { name: /同步到环境变量/ });
    expect(enabledToggle).not.toBeChecked();

    await userEvent.click(screen.getByRole("combobox", { name: "手动代理" }));
    await userEvent.click(screen.getByRole("option", { name: "关闭" }));
    const disabledToggle = await screen.findByRole("checkbox", { name: /同步到环境变量/ });
    expect(disabledToggle).not.toBeChecked();

    const proxyCard = screen.getByRole("heading", { name: "代理" }).closest("section");
    const proxyText = (proxyCard as HTMLElement | null)?.textContent ?? "";
    expect(proxyText).toMatch(/同步到环境变量|同步环境变量/);
    expect(proxyText).toMatch(/新开终端|新启动.*进程|生效/);
    expect(proxyText).toMatch(/HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|NO_PROXY/);
  });

  it("AC-10 开启开关后保存会传递 sync_env: true；切回不改动时清空 proxy 为 null", async () => {
    renderEditor();
    await openProxyTab();
    await userEvent.click(screen.getByRole("combobox", { name: "手动代理" }));
    await userEvent.click(screen.getByRole("option", { name: "关闭" }));
    await userEvent.click(await screen.findByRole("checkbox", { name: /同步到环境变量/ }));
    await userEvent.click(screen.getByRole("button", { name: "保存模式配置" }));
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith(
        expect.objectContaining({
          proxy: expect.objectContaining({ enabled: false, sync_env: true }),
        }),
      ),
    );

    await userEvent.click(screen.getByRole("combobox", { name: "手动代理" }));
    await userEvent.click(screen.getByRole("option", { name: "不修改" }));
    await userEvent.click(screen.getByRole("button", { name: "保存模式配置" }));
    await waitFor(() => expect(mocks.save).toHaveBeenLastCalledWith(expect.objectContaining({ proxy: null })));
  });
});

describe("AC-11 scenario-format 文案与预览对话框脱敏", () => {
  it("AC-11 sync_env=true 时卡片与详情显示同步环境变量；false 或未定义保持既有文案", () => {
    const enabledOn: EnvironmentScene = {
      ...baseScene,
      proxy: {
        enabled: true,
        server_profile_id: "lab",
        bypass_profile_ids: [],
        bypass_local: false,
        sync_env: true,
      },
    };
    const enabledOff: EnvironmentScene = {
      ...baseScene,
      proxy: { ...enabledOn.proxy!, sync_env: false },
    };
    const disabledOn: EnvironmentScene = {
      ...baseScene,
      proxy: {
        enabled: false,
        server_profile_id: "",
        bypass_profile_ids: [],
        bypass_local: false,
        sync_env: true,
      },
    };
    const disabledOff: EnvironmentScene = {
      ...baseScene,
      proxy: { ...disabledOn.proxy!, sync_env: false },
    };

    expect(proxyCardValue(enabledOn, configs)).toContain("同步环境变量");
    expect(proxyCardValue(disabledOn, configs)).toContain("同步环境变量");
    expect(scenarioChips(enabledOn, configs).join("|")).toContain("同步环境变量");
    expect(scenarioCardRows(enabledOn, configs).find((row) => row.key === "代理")?.value).toContain("同步环境变量");
    expect(
      buildScenarioDetails(enabledOn, configs)
        .proxy.rows.map((row) => row.value)
        .join("|"),
    ).toContain("同步环境变量");
    expect(
      buildScenarioDetails(disabledOn, configs)
        .proxy.rows.map((row) => row.value)
        .join("|"),
    ).toContain("同步环境变量");

    // false 或未定义时保持既有文案
    expect(proxyCardValue(enabledOff, configs)).toBe("10.0.0.8:8080");
    expect(proxyCardValue(disabledOff, configs)).toBe("关闭");
    expect(
      buildScenarioDetails(enabledOff, configs)
        .proxy.rows.map((row) => row.value)
        .join("|"),
    ).not.toContain("同步环境变量");
    expect(
      buildScenarioDetails(disabledOff, configs)
        .proxy.rows.map((row) => row.value)
        .join("|"),
    ).not.toContain("同步环境变量");
  });

  it("AC-11 预览对话框在用户环境变量分组展示脱敏后的前后值", async () => {
    const preview: ScenePreview = {
      token: "preview-token",
      name: baseScene.name,
      expires_in_seconds: 120,
      one_click_ready: false,
      items: [
        {
          label: "用户环境变量",
          before: "已捕获用户配置与进程值快照（值不外传）",
          after:
            "HTTP_PROXY：[含身份信息的值已隐藏]；HTTPS_PROXY：[含身份信息的值已隐藏]；ALL_PROXY：[含身份信息的值已隐藏]",
        },
      ],
    };
    render(
      <ConfirmProvider>
        <ScenarioSwitchDialog
          sceneName={baseScene.name}
          currentName={null}
          preview={preview}
          busy={false}
          onCancel={() => {}}
          onApply={() => {}}
        />
      </ConfirmProvider>,
    );
    const dialog = await screen.findByRole("dialog", { name: /切换到/ });
    const heading = within(dialog).getByRole("heading", { name: "环境变量" });
    const section = heading.closest("section") as HTMLElement;
    expect(section.textContent).toContain("用户环境变量");
    expect(section.textContent).toContain("[含身份信息的值已隐藏]");
    expect(section.textContent).not.toContain("secret");
    expect(section.textContent).not.toContain("user:secret");
  });
});

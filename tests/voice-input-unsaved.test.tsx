import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, Link, Outlet, RouterProvider } from "react-router-dom";
import { ConfirmProvider } from "@/components/layout/ConfirmProvider";
import { UnsavedChangesProvider } from "@/components/settings/UnsavedChangesProvider";
import VoiceInputPage, { isVoiceSettingsDirty } from "@/pages/VoiceInputPage";
import type { VoiceSettings } from "@/lib/voice-input";
import {
  baseVoiceSettings,
  baseVoiceStatus,
  bodyText,
  cardOf,
  feedbackShown,
  inputFor,
  openTab,
  readyProvider,
  renderVoicePage,
  sampleDevices,
  savedSettings,
  settingsWith,
} from "./helpers/voice-page";

const api = vi.hoisted(() => ({
  loadVoiceSettings: vi.fn(),
  saveVoiceSettings: vi.fn(),
  getVoiceStatus: vi.fn(),
  getVoiceDevices: vi.fn(),
  cancelVoiceInput: vi.fn(),
  getVoiceProviderStatus: vi.fn(),
  listVoiceHistory: vi.fn(),
  correctVoiceHistory: vi.fn(),
  deleteVoiceHistory: vi.fn(),
  clearVoiceHistory: vi.fn(),
  getVoiceCorrectionSuggestions: vi.fn(),
}));
const notifications = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  loading: vi.fn(),
  dismiss: vi.fn(),
}));
vi.mock("@/lib/voice-input", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/voice-input")>();
  return { ...actual, ...api };
});
vi.mock("@/lib/toast", () => ({ toast: notifications }));

const defaults: VoiceSettings = { ...baseVoiceSettings };

beforeEach(() => {
  vi.resetAllMocks();
  api.loadVoiceSettings.mockResolvedValue({ ...defaults });
  api.getVoiceDevices.mockResolvedValue(sampleDevices);
  api.getVoiceStatus.mockResolvedValue({ ...baseVoiceStatus });
  api.getVoiceProviderStatus.mockResolvedValue({ ...readyProvider });
  api.saveVoiceSettings.mockResolvedValue(undefined);
  api.cancelVoiceInput.mockResolvedValue(undefined);
  api.listVoiceHistory.mockResolvedValue([]);
  api.deleteVoiceHistory.mockResolvedValue(undefined);
  api.clearVoiceHistory.mockResolvedValue(undefined);
  api.getVoiceCorrectionSuggestions.mockResolvedValue([]);
});

afterEach(cleanup);

const changedFields: Array<[string, Partial<VoiceSettings>]> = [
  ["启用", { enabled: true }],
  ["麦克风", { microphone: "Microphone" }],
  ["麦克风设备", { microphone_id: "wasapi:{0.0.1.00000000}.{id}" }],
  ["智能整理", { polish: true }],
  ["局部上下文", { read_context: true }],
  ["剪贴板粘贴", { clipboard_delivery: true }],
  ["预录缓冲", { pre_roll_enabled: true }],
  ["保存听写历史", { save_history: true }],
  ["个人词典", { vocabulary: ["Tauri"] }],
  ["词语替换", { replacements: [{ from: "涛里", to: "Tauri", executable: null, word_boundary: false }] }],
  ["应用规则", { app_rules: [{ executable: "Code.exe", scene: "code" }] }],
];

describe("智能输入法未保存判定", () => {
  it("设置与基准一致时不算未保存", () => {
    expect(isVoiceSettingsDirty(defaults, defaults)).toBe(false);
  });

  it.each(changedFields)("%s 改动后进入未保存", (_, patch) => {
    expect(isVoiceSettingsDirty({ ...defaults, ...patch }, defaults)).toBe(true);
  });

  it("缺省的替换列表与空数组等价", () => {
    expect(isVoiceSettingsDirty({ ...defaults, replacements: undefined }, defaults)).toBe(false);
  });

  it("保存时固定写入的 provider 不计入未保存", () => {
    expect(isVoiceSettingsDirty({ ...defaults, provider: "deepseek" }, defaults)).toBe(false);
  });

  it("保存成功后与基准一致，回到已保存", () => {
    const saved: VoiceSettings = { ...defaults, enabled: true, vocabulary: ["Tauri"] };
    expect(isVoiceSettingsDirty(saved, { ...saved })).toBe(false);
  });
});

describe("智能输入法全局保存栏", () => {
  it("AC-3 页头无常驻保存按钮与设置已保存文字，改动后出现粘性保存栏，撤销恢复，保存成功隐藏并反馈", async () => {
    const user = userEvent.setup();
    renderVoicePage();
    await screen.findByRole("tab", { name: "输入" });
    expect(screen.queryByRole("button", { name: "保存设置" })).not.toBeInTheDocument();
    expect(screen.queryByText("设置已保存")).not.toBeInTheDocument();
    const help = screen.getByRole("button", { name: "智能输入法说明" });
    await user.hover(help);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "录音经 DeepSeek 转写后写入原输入位置；只在原输入框写入文字，不发送消息或执行命令。",
    );
    await openTab(user, "设置");
    const polish = screen.getByRole("switch", { name: "智能整理" });
    await user.click(polish);
    expect(await screen.findByText("有未保存的更改")).toBeVisible();
    const saveButton = screen.getByRole("button", { name: "保存设置" });
    expect(saveButton.closest("[class*='sticky']")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "撤销更改" }));
    expect(polish).toHaveAttribute("aria-checked", "false");
    expect(screen.queryByText("有未保存的更改")).not.toBeInTheDocument();
    expect(api.saveVoiceSettings).not.toHaveBeenCalled();
    await user.click(polish);
    await user.click(screen.getByRole("button", { name: "保存设置" }));
    await waitFor(() => expect(api.saveVoiceSettings).toHaveBeenCalled());
    expect(savedSettings(api.saveVoiceSettings)).toEqual(
      expect.objectContaining({ polish: true, provider: "deepseek" }),
    );
    await waitFor(() => expect(screen.queryByText("有未保存的更改")).not.toBeInTheDocument());
    await waitFor(() =>
      expect(feedbackShown(notifications, "success", /保存/) || /已保存|保存成功/.test(bodyText())).toBe(true),
    );
  });

  it("AC-3 保存失败显示错误并保留草稿，允许再次保存", async () => {
    api.saveVoiceSettings.mockRejectedValueOnce(new Error("设置写入失败"));
    const user = userEvent.setup();
    renderVoicePage();
    await screen.findByRole("tab", { name: "输入" });
    await openTab(user, "设置");
    const polish = screen.getByRole("switch", { name: "智能整理" });
    await user.click(polish);
    await user.click(screen.getByRole("button", { name: "保存设置" }));
    await waitFor(() =>
      expect(bodyText().includes("设置写入失败") || feedbackShown(notifications, "error", /设置写入失败/)).toBe(true),
    );
    expect(await screen.findByText("有未保存的更改")).toBeVisible();
    expect(polish).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByRole("button", { name: "保存设置" }));
    await waitFor(() => expect(api.saveVoiceSettings).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText("有未保存的更改")).not.toBeInTheDocument());
  });

  it("AC-3 保存中按钮禁用并显示加载指示", async () => {
    let resolveSave: (() => void) | undefined;
    api.saveVoiceSettings.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        }),
    );
    const user = userEvent.setup();
    renderVoicePage();
    await screen.findByRole("tab", { name: "输入" });
    await openTab(user, "设置");
    await user.click(screen.getByRole("switch", { name: "智能整理" }));
    const saveButton = screen.getByRole("button", { name: "保存设置" });
    await user.click(saveButton);
    await waitFor(() => expect(saveButton).toBeDisabled());
    expect(saveButton.querySelector(".animate-spin")).not.toBeNull();
    resolveSave?.();
    await waitFor(() => expect(screen.queryByText("有未保存的更改")).not.toBeInTheDocument());
  });

  it("AC-3 校验错误阻止保存，撤销更改恢复已保存值并清空草稿与错误", async () => {
    const user = userEvent.setup();
    renderVoicePage();
    await screen.findByRole("tab", { name: "输入" });
    await openTab(user, "词典与规则");
    const dictionary = cardOf("个人词典");
    const term = inputFor(dictionary, /术语/);
    await user.type(term, "Tauri");
    await user.click(within(dictionary).getByRole("button", { name: "添加术语" }));
    expect(await screen.findByText("有未保存的更改")).toBeVisible();
    expect(within(dictionary).getByText("Tauri")).toBeVisible();
    await user.clear(term);
    await user.type(term, "tauri");
    await user.click(within(dictionary).getByRole("button", { name: "添加术语" }));
    expect(await within(dictionary).findByRole("alert")).toHaveTextContent(/已在词典|重复|已存在/);
    await user.clear(term);
    await user.type(term, "草稿未提交");
    await user.click(screen.getByRole("button", { name: "撤销更改" }));
    expect(within(dictionary).queryByRole("alert")).not.toBeInTheDocument();
    expect(within(dictionary).queryByText("Tauri")).not.toBeInTheDocument();
    expect(term).toHaveValue("");
    expect(screen.queryByText("有未保存的更改")).not.toBeInTheDocument();
    expect(api.saveVoiceSettings).not.toHaveBeenCalled();
  });

  it("AC-3 存在校验错误时保存按钮禁用并就地显示", async () => {
    api.loadVoiceSettings.mockResolvedValue(
      settingsWith({
        app_rules: [
          { executable: "Code.exe", scene: "code" },
          { executable: "code.EXE", scene: "document" },
        ],
      }),
    );
    const user = userEvent.setup();
    renderVoicePage();
    await screen.findByRole("tab", { name: "输入" });
    await openTab(user, "词典与规则");
    const rules = cardOf("应用规则");
    expect(await within(rules).findByRole("alert")).toHaveTextContent(/同一个应用只能有一条规则|重复规则/);
    await user.click(within(rules).getAllByRole("button", { name: "添加规则" })[0]);
    expect(await screen.findByText("有未保存的更改")).toBeVisible();
    expect(screen.getByRole("button", { name: "保存设置" })).toBeDisabled();
  });
});

describe("智能输入法离开确认", () => {
  it("AC-3 有未保存设置时离开需要确认，保存后不再拦截", async () => {
    const user = userEvent.setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const router = createMemoryRouter(
      [
        {
          element: (
            <ConfirmProvider>
              <UnsavedChangesProvider>
                <Outlet />
              </UnsavedChangesProvider>
            </ConfirmProvider>
          ),
          children: [
            {
              path: "/voice",
              element: (
                <>
                  <Link to="/done">离开语音页</Link>
                  <VoiceInputPage />
                </>
              ),
            },
            { path: "/done", element: <p>目标页面</p> },
          ],
        },
      ],
      { initialEntries: ["/voice"] },
    );
    render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );

    await screen.findByRole("tab", { name: "输入" });
    await openTab(user, "设置");
    await user.click(screen.getByRole("switch", { name: "智能整理" }));
    await waitFor(() => expect(screen.getByText("有未保存的更改")).toBeVisible());
    await user.click(screen.getByRole("link", { name: "离开语音页" }));

    expect(await screen.findByRole("alertdialog")).toBeVisible();
    expect(screen.getByText("当前修改尚未保存。离开将丢弃这些修改。")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "取消" }));
    expect(router.state.location.pathname).toBe("/voice");
    expect(screen.getByRole("switch", { name: "智能整理" })).toHaveAttribute("aria-checked", "true");

    await user.click(screen.getByRole("button", { name: "保存设置" }));
    await waitFor(() => expect(screen.queryByText("有未保存的更改")).not.toBeInTheDocument());
    await user.click(screen.getByRole("link", { name: "离开语音页" }));
    expect(await screen.findByText("目标页面")).toBeVisible();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});

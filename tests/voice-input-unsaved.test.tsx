import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, Link, Outlet, RouterProvider } from "react-router-dom";
import { ConfirmProvider } from "@/components/layout/ConfirmProvider";
import { UnsavedChangesProvider } from "@/components/settings/UnsavedChangesProvider";
import VoiceInputPage, { isVoiceSettingsDirty } from "@/pages/VoiceInputPage";
import type { VoiceSettings } from "@/lib/voice-input";

const api = vi.hoisted(() => ({
  loadVoiceSettings: vi.fn(),
  saveVoiceSettings: vi.fn(),
  getVoiceStatus: vi.fn(),
  getVoiceDevices: vi.fn(),
  cancelVoiceInput: vi.fn(),
  minimaxStatus: vi.fn(),
}));
vi.mock("@/lib/voice-input", () => api);
vi.mock("@/lib/minimax", () => ({ minimaxStatus: api.minimaxStatus }));

const defaults: VoiceSettings = {
  enabled: false,
  clipboard_delivery: false,
  microphone: null,
  provider: null,
  language: null,
  vocabulary: [],
  app_rules: [],
  replacements: [],
  read_context: false,
  polish: false,
};

beforeEach(() => {
  vi.resetAllMocks();
  api.loadVoiceSettings.mockResolvedValue(defaults);
  api.getVoiceDevices.mockResolvedValue([{ id: null, name: "Microphone", device_type: "麦克风", interface_type: "" }]);
  api.getVoiceStatus.mockResolvedValue({
    phase: "idle",
    text: null,
    raw_text: null,
    error: null,
    scene: "plain",
    executable: "",
    context_available: false,
  });
  api.minimaxStatus.mockResolvedValue({ authenticated: true });
  api.saveVoiceSettings.mockResolvedValue(undefined);
});

afterEach(cleanup);

const changedFields: Array<[string, Partial<VoiceSettings>]> = [
  ["启用", { enabled: true }],
  ["麦克风", { microphone: "Microphone" }],
  ["麦克风设备", { microphone_id: "wasapi:{0.0.1.00000000}.{id}" }],
  ["识别语言", { language: "zh" }],
  ["智能整理", { polish: true }],
  ["局部上下文", { read_context: true }],
  ["剪贴板粘贴", { clipboard_delivery: true }],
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
    expect(isVoiceSettingsDirty({ ...defaults, provider: "minimax" }, defaults)).toBe(false);
  });

  it("保存成功后与基准一致，回到已保存", () => {
    const saved: VoiceSettings = { ...defaults, enabled: true, vocabulary: ["Tauri"] };
    expect(isVoiceSettingsDirty(saved, { ...saved })).toBe(false);
  });
});

describe("智能输入法离开确认", () => {
  it("有未保存设置时离开需要确认，保存后不再拦截", async () => {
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

    await user.click(await screen.findByLabelText("智能整理"));
    await waitFor(() => expect(screen.getByText("尚未保存")).toBeVisible());
    await user.click(screen.getByRole("link", { name: "离开语音页" }));

    expect(await screen.findByRole("alertdialog")).toBeVisible();
    expect(screen.getByText("当前修改尚未保存。离开将丢弃这些修改。")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "取消" }));
    expect(router.state.location.pathname).toBe("/voice");
    expect(screen.getByLabelText("智能整理")).toHaveAttribute("aria-checked", "true");

    await user.click(screen.getByRole("button", { name: "保存设置" }));
    expect(await screen.findByText("设置已保存")).toBeVisible();
    await user.click(screen.getByRole("link", { name: "离开语音页" }));
    expect(await screen.findByText("目标页面")).toBeVisible();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});

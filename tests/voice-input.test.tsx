import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import VoiceInputPage from "@/pages/VoiceInputPage";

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
const defaults = {
  enabled: false,
  clipboard_delivery: false,
  microphone: null,
  provider: null,
  language: null,
  vocabulary: [],
  app_rules: [],
  read_context: false,
  polish: false,
};
function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <VoiceInputPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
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
  api.cancelVoiceInput.mockResolvedValue(undefined);
});
afterEach(cleanup);
describe("MMX 智能输入法", () => {
  it("替换词独立于智能整理保存，限定应用并保留完整词设置", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("tab", { name: "个人词典" }));
    await user.type(screen.getByLabelText("替换原词"), "涛里");
    await user.type(screen.getByLabelText("替换目标词"), "Tauri");
    await user.click(screen.getByRole("button", { name: "添加替换" }));
    await user.type(screen.getByLabelText("替换 1 应用范围"), "Code.exe");
    await user.click(screen.getByLabelText("完整词匹配"));
    await user.click(screen.getByRole("button", { name: "保存设置" }));
    await waitFor(() =>
      expect(api.saveVoiceSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          polish: false,
          replacements: [{ from: "涛里", to: "Tauri", executable: "Code.exe", word_boundary: true }],
        }),
        expect.anything(),
      ),
    );
    cleanup();
    api.loadVoiceSettings.mockResolvedValue({
      ...defaults,
      replacements: [{ from: "涛里", to: "Tauri", executable: "Code.exe", word_boundary: true }],
    });
    renderPage();
    await user.click(await screen.findByRole("tab", { name: "个人词典" }));
    expect(screen.getByLabelText("替换 1 应用范围")).toHaveValue("Code.exe");
    expect(screen.getByLabelText("完整词匹配")).toHaveAttribute("aria-checked", "true");
  });
  it("重复应用规则不能保存，合并后保存应用级交付和隐私设置", async () => {
    api.loadVoiceSettings.mockResolvedValue({
      ...defaults,
      app_rules: [
        { executable: "Code.exe", scene: "code" },
        { executable: "code.EXE", scene: "document" },
      ],
    });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("tab", { name: "应用规则" }));
    expect(screen.getByRole("button", { name: "保存设置" })).toBeDisabled();
    expect(screen.getByText("同一个应用只能有一条规则，请合并重复规则。")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "移除规则 2" }));
    await user.click(screen.getByLabelText("规则 1 写入方式"));
    await user.click(await screen.findByRole("option", { name: "Ctrl+Shift+V 粘贴" }));
    await user.click(screen.getByLabelText("规则 1 局部上下文"));
    await user.click(await screen.findByRole("option", { name: "禁用" }));
    await user.click(screen.getByRole("button", { name: "保存设置" }));
    await waitFor(() =>
      expect(api.saveVoiceSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          app_rules: [expect.objectContaining({ delivery: "ctrl_shift_v", read_context: false })],
        }),
        expect.anything(),
      ),
    );
  });
  it("认证后启用，保存后刷新读回，不再要求本地模型", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByLabelText("启用智能输入法"));
    expect(screen.getByText("尚未保存")).toBeVisible();
    await user.click(screen.getByLabelText("麦克风"));
    await user.click(await screen.findByRole("option", { name: "Microphone" }));
    await user.click(screen.getByRole("button", { name: "保存设置" }));
    await waitFor(() =>
      expect(api.saveVoiceSettings).toHaveBeenCalledWith(
        expect.objectContaining({ enabled: true, microphone: "Microphone", provider: "minimax" }),
        expect.anything(),
      ),
    );
    expect(await screen.findByText("设置已保存")).toBeVisible();
    expect(screen.queryByText("尚未保存")).not.toBeInTheDocument();
    cleanup();
    api.loadVoiceSettings.mockResolvedValue({
      ...defaults,
      enabled: true,
      microphone: "Microphone",
      provider: "minimax",
    });
    renderPage();
    expect(await screen.findByLabelText("启用智能输入法")).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByLabelText("本地 Whisper 模型")).not.toBeInTheDocument();
  });
  it("认证未确认时阻止保存启用", async () => {
    api.minimaxStatus.mockResolvedValue({ authenticated: false });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByLabelText("启用智能输入法"));
    expect(screen.getByRole("button", { name: "保存设置" })).toBeDisabled();
  });
  it("保存失败保留修改与当前位置，允许再次保存", async () => {
    api.saveVoiceSettings.mockRejectedValueOnce(new Error("设置写入失败"));
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByLabelText("智能整理"));
    await user.click(screen.getByRole("button", { name: "保存设置" }));
    expect(await screen.findByText("设置写入失败")).toBeVisible();
    expect(screen.getByLabelText("智能整理")).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByRole("button", { name: "保存设置" }));
    expect(await screen.findByText("设置已保存")).toBeVisible();
  });
  it("词典去重并保存，界面直接显示上下文发送后果", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByLabelText("启用智能输入法");
    await user.click(screen.getByRole("tab", { name: "个人词典" }));
    await user.type(screen.getByLabelText("新增词典术语"), "Tauri");
    await user.click(screen.getByRole("button", { name: "添加术语" }));
    await user.type(screen.getByLabelText("新增词典术语"), "tauri");
    await user.click(screen.getByRole("button", { name: "添加术语" }));
    expect(screen.getByText("该术语已在词典中。")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "保存设置" }));
    await waitFor(() =>
      expect(api.saveVoiceSettings).toHaveBeenCalledWith(
        expect.objectContaining({ vocabulary: ["Tauri"] }),
        expect.anything(),
      ),
    );
    await user.click(screen.getByRole("tab", { name: "高级设置" }));
    expect(screen.getByText(/局部文本与转写会发送给 MiniMax/)).toBeVisible();
  });
  it("准备期间明确提示等待，准备失败可用原设置重新准备", async () => {
    api.loadVoiceSettings.mockResolvedValue({ ...defaults, enabled: true, provider: "minimax" });
    api.getVoiceStatus.mockResolvedValue({
      phase: "preparing",
      recorder_ready: false,
      text: null,
      raw_text: null,
      error: null,
      scene: "plain",
      executable: "",
      context_available: false,
    });
    const user = userEvent.setup();
    renderPage();
    await waitFor(() => expect(screen.getByText("正在准备麦克风")).toBeVisible());
    expect(screen.getByText("等待麦克风就绪")).toBeVisible();
    expect(screen.getByRole("button", { name: "重新准备麦克风" })).toBeDisabled();
    api.getVoiceStatus.mockResolvedValue({
      phase: "failed",
      recorder_ready: false,
      text: null,
      raw_text: null,
      error: "麦克风准备失败",
      scene: "plain",
      executable: "",
      context_available: false,
    });
    await waitFor(() => expect(screen.getByText("麦克风准备失败")).toBeVisible(), { timeout: 2000 });
    await user.click(screen.getByRole("button", { name: "重新准备麦克风" }));
    expect(api.saveVoiceSettings).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: true, provider: "minimax" }),
      expect.anything(),
    );
  });
  it("失败保留原文和整理结果，整理期间可以取消", async () => {
    api.loadVoiceSettings.mockResolvedValue({ ...defaults, enabled: true, provider: "minimax" });
    api.getVoiceStatus.mockResolvedValue({
      phase: "polishing",
      text: "整理结果",
      raw_text: "原转写",
      error: "输入目标已变化，结果已保留",
      scene: "chat",
      executable: "Chat.exe",
      context_available: true,
    });
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByDisplayValue("整理结果")).toHaveAttribute("readonly");
    await waitFor(() => expect(screen.getByText("输入目标已变化，结果已保留")).toBeVisible());
    await user.click(screen.getByText("查看原始转写"));
    expect(screen.getByText("原转写")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "取消当前输入" }));
    expect(api.cancelVoiceInput).toHaveBeenCalledOnce();
  });
});

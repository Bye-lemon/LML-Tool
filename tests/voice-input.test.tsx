import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { VoiceSettings } from "@/lib/voice-input";
import {
  baseVoiceSettings,
  baseVoiceStatus,
  bodyText,
  cardOf,
  feedbackShown,
  inputFor,
  installClipboard,
  openTab,
  readyProvider,
  renderVoicePage,
  sampleDevices,
  savedSettings,
  settingsWith,
  statusWith,
  textOf,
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

beforeEach(() => {
  vi.resetAllMocks();
  api.loadVoiceSettings.mockResolvedValue({ ...baseVoiceSettings });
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

describe("信息架构与页头", () => {
  it("AC-1 仅四个 Tab 且默认输入，键盘手动激活沿用共享 Tabs", async () => {
    const user = userEvent.setup();
    renderVoicePage();
    const tabs = await screen.findAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent?.trim())).toEqual(["输入", "词典与规则", "听写历史", "设置"]);
    expect(screen.getByRole("tab", { name: "输入" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("tab", { name: "个人词典" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "应用规则" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "高级设置" })).not.toBeInTheDocument();
    expect(await screen.findByRole("switch", { name: /^启用/ })).toBeVisible();
    await user.click(screen.getByRole("tab", { name: "输入" }));
    await user.keyboard("{ArrowRight}");
    const dictionaryTab = screen.getByRole("tab", { name: "词典与规则" });
    await waitFor(() => expect(dictionaryTab).toHaveFocus());
    expect(dictionaryTab).toHaveAttribute("aria-selected", "false");
    expect(screen.getByRole("switch", { name: /^启用/ })).toBeVisible();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(dictionaryTab).toHaveAttribute("aria-selected", "true"));
    expect(await screen.findByText("个人词典")).toBeVisible();
  });

  it("AC-2 空态无引文、结果空态按住左 Alt 引导，无重复分区标题与跨区保存指示", async () => {
    const user = userEvent.setup();
    renderVoicePage();
    await screen.findByRole("tab", { name: "输入" });
    expect(await screen.findByText("还没有结果")).toBeVisible();
    expect(screen.getByText("按住左 Alt 说一句话，转写结果会显示在这里。")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^复制/ })).not.toBeInTheDocument();
    expect(bodyText()).not.toMatch(/键入/);
    expect(document.querySelector("blockquote")).toBeNull();
    for (const quote of ["虚室生白。", "埏埴以为器，当其无，有器之用。", "我的语言的界限，就是我的世界的界限。"]) {
      expect(bodyText()).not.toContain(quote);
    }
    for (const tabName of ["输入", "词典与规则", "听写历史", "设置"]) {
      await openTab(user, tabName);
      for (const forbidden of ["输入", "词典与规则", "听写历史", "设置"]) {
        expect(screen.queryByRole("heading", { name: forbidden })).not.toBeInTheDocument();
      }
      expect(bodyText()).not.toMatch(/点击页面上方|需点击.*保存设置|保存设置.*生效/);
      expect(bodyText()).not.toMatch(/键入/);
      expect(document.querySelector("blockquote")).toBeNull();
    }
  });
});

describe("输入控制台", () => {
  it.each([
    ["preparing", "正在准备麦克风"],
    ["idle", "等待输入"],
    ["recording", "正在聆听"],
    ["recognizing", "DeepSeek 正在转写"],
    ["polishing", "DeepSeek 正在整理"],
    ["ready", "等待写入"],
    ["failed", "需要处理"],
  ])("AC-4 阶段 %s 显示映射文案 %s", async (phase, label) => {
    api.loadVoiceSettings.mockResolvedValue(settingsWith({ enabled: true }));
    api.getVoiceStatus.mockResolvedValue(statusWith({ phase, recorder_ready: phase !== "preparing" }));
    renderVoicePage();
    expect((await screen.findAllByText(label)).length).toBeGreaterThan(0);
  });

  it("AC-4 未启用时显示未启用，有 executable 时显示应用、场景与规则来源", async () => {
    renderVoicePage();
    await screen.findByRole("tab", { name: "输入" });
    expect(await screen.findByText("智能输入法未启用")).toBeVisible();
    cleanup();
    api.loadVoiceSettings.mockResolvedValue(settingsWith({ enabled: true }));
    api.getVoiceStatus.mockResolvedValue(
      statusWith({ phase: "idle", executable: "Code.exe", scene: "code", matched_rule: true }),
    );
    renderVoicePage();
    await screen.findByRole("tab", { name: "输入" });
    await waitFor(() => expect(bodyText()).toMatch(/Code\.exe\s*·\s*代码\s*·\s*应用规则/));
    cleanup();
    api.getVoiceStatus.mockResolvedValue(
      statusWith({ phase: "idle", executable: "Chat.exe", scene: "chat", matched_rule: false }),
    );
    renderVoicePage();
    await screen.findByRole("tab", { name: "输入" });
    await waitFor(() => expect(bodyText()).toMatch(/Chat\.exe\s*·\s*聊天\s*·\s*默认规则/));
  });

  it("AC-4 快捷键文案覆盖 idle、recording、处理中与麦克风未就绪", async () => {
    api.loadVoiceSettings.mockResolvedValue(settingsWith({ enabled: true }));
    api.getVoiceStatus.mockResolvedValue(statusWith({ phase: "idle", recorder_ready: true }));
    const first = renderVoicePage();
    await screen.findByRole("tab", { name: "输入" });
    await waitFor(() => {
      expect(bodyText()).toContain("按住左 Alt 说话");
      expect(bodyText()).toMatch(/松开后转写并写入\s*·\s*Esc 取消/);
    });
    first.unmount();
    api.getVoiceStatus.mockResolvedValue(statusWith({ phase: "recording" }));
    const second = renderVoicePage();
    expect(await screen.findByText("松开左 Alt 结束录音")).toBeVisible();
    second.unmount();
    for (const phase of ["recognizing", "polishing"]) {
      api.getVoiceStatus.mockResolvedValue(statusWith({ phase }));
      const third = renderVoicePage();
      expect(await screen.findByText(/正在处理本次录音\s*·\s*Esc 取消/)).toBeVisible();
      third.unmount();
    }
    api.getVoiceStatus.mockResolvedValue(statusWith({ phase: "idle", recorder_ready: false }));
    renderVoicePage();
    await screen.findByRole("tab", { name: "输入" });
    await waitFor(() => expect(bodyText()).toMatch(/麦克风.*准备|准备.*麦克风/));
  });

  it.each(["recording", "recognizing", "polishing"])(
    "AC-4 %s 阶段显示取消当前输入并调用 voice_input_cancel",
    async (phase) => {
      api.loadVoiceSettings.mockResolvedValue(settingsWith({ enabled: true }));
      api.getVoiceStatus.mockResolvedValue(statusWith({ phase }));
      const user = userEvent.setup();
      renderVoicePage();
      const cancel = await screen.findByRole("button", { name: "取消当前输入" });
      await user.click(cancel);
      expect(api.cancelVoiceInput).toHaveBeenCalledOnce();
    },
  );

  it("AC-4 recording 且 audio_level 为有限数值时显示具名电平表，aria-valuenow 随数值变化并夹取 0–1", async () => {
    api.loadVoiceSettings.mockResolvedValue(settingsWith({ enabled: true }));
    const levels: Array<[number, string]> = [
      [0.42, "0.42"],
      [1.7, "1"],
      [-0.3, "0"],
    ];
    for (const [level, expected] of levels) {
      api.getVoiceStatus.mockResolvedValue(statusWith({ phase: "recording", audio_level: level }));
      const view = renderVoicePage();
      const meter = await screen.findByRole("meter", { name: "录音电平" });
      expect(meter).toHaveAttribute("aria-valuemin", "0");
      expect(meter).toHaveAttribute("aria-valuemax", "1");
      expect(meter).toHaveAttribute("aria-valuenow", expected);
      view.unmount();
      cleanup();
    }
  });

  it("AC-4 recording 无 audio_level 时不渲染电平面板，也不使用伪造脉冲动画", async () => {
    api.loadVoiceSettings.mockResolvedValue(settingsWith({ enabled: true }));
    for (const audioLevel of [undefined, Number.NaN]) {
      api.getVoiceStatus.mockResolvedValue(
        audioLevel === undefined
          ? statusWith({ phase: "recording" })
          : statusWith({ phase: "recording", audio_level: audioLevel }),
      );
      const view = renderVoicePage();
      expect(await screen.findByText("正在聆听")).toBeVisible();
      expect(screen.queryByRole("meter")).not.toBeInTheDocument();
      expect(bodyText()).not.toMatch(/录音电平/);
      expect(view.container.querySelector("[class*='animate-pulse']")).toBeNull();
      view.unmount();
      cleanup();
    }
  });

  it.each(["idle", "recognizing", "polishing"])("AC-4 %s 阶段即使带 audio_level 也不渲染电平表", async (phase) => {
    api.loadVoiceSettings.mockResolvedValue(settingsWith({ enabled: true }));
    api.getVoiceStatus.mockResolvedValue(statusWith({ phase, audio_level: 0.5, recorder_ready: true }));
    renderVoicePage();
    await screen.findByRole("tab", { name: "输入" });
    await waitFor(() => expect(bodyText()).toMatch(phase === "idle" ? "等待输入" : "正在处理本次录音"));
    expect(screen.queryByRole("meter", { name: "录音电平" })).not.toBeInTheDocument();
    expect(bodyText()).not.toMatch(/录音电平/);
  });

  it("AC-4 电平表在减少动效下无过渡、无脉冲（样式类断言；实际动画效果留人工核对）", async () => {
    api.loadVoiceSettings.mockResolvedValue(settingsWith({ enabled: true }));
    api.getVoiceStatus.mockResolvedValue(statusWith({ phase: "recording", audio_level: 0.6 }));
    renderVoicePage();
    const meter = await screen.findByRole("meter", { name: "录音电平" });
    const bars = Array.from(meter.querySelectorAll("[aria-hidden='true']"));
    expect(bars.length).toBeGreaterThan(0);
    for (const bar of bars) {
      expect(bar.className).toContain("motion-reduce:transition-none");
      expect(bar.className).not.toMatch(/animate-(?:pulse|bounce|spin)/);
    }
    expect(meter.className).not.toMatch(/animate-pulse/);
  });

  it("AC-4 idle 不显示取消按钮，status.error 以 role=alert 显示，无 error 时显示 notice", async () => {
    renderVoicePage();
    await screen.findByRole("tab", { name: "输入" });
    await waitFor(() => expect(screen.queryByRole("button", { name: "取消当前输入" })).not.toBeInTheDocument());
    cleanup();
    api.getVoiceStatus.mockResolvedValue(statusWith({ phase: "failed", error: "麦克风准备失败" }));
    renderVoicePage();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("麦克风准备失败");
    cleanup();
    api.getVoiceStatus.mockResolvedValue(statusWith({ phase: "recording", notice: "录音已中断" }));
    renderVoicePage();
    expect(await screen.findByText("录音已中断")).toBeVisible();
  });

  it("AC-4 失败保留原文和整理结果，整理期间可以取消", async () => {
    api.loadVoiceSettings.mockResolvedValue(settingsWith({ enabled: true }));
    api.getVoiceStatus.mockResolvedValue(
      statusWith({
        phase: "polishing",
        text: "整理结果",
        raw_text: "原转写",
        error: "输入目标已变化，结果已保留",
        scene: "chat",
        executable: "Chat.exe",
        context_available: true,
      }),
    );
    const user = userEvent.setup();
    renderVoicePage();
    expect(await screen.findByDisplayValue("整理结果")).toHaveAttribute("readonly");
    expect(await screen.findByText("输入目标已变化，结果已保留")).toBeVisible();
    await user.click(screen.getByText("查看原始转写"));
    expect(screen.getByText("原转写")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "取消当前输入" }));
    expect(api.cancelVoiceInput).toHaveBeenCalledOnce();
  });
});

describe("启用开关与服务状态", () => {
  it("AC-5 启用开关修改计入未保存，保存强制 provider 为 deepseek 并回读", async () => {
    const user = userEvent.setup();
    renderVoicePage();
    const enabled = await screen.findByRole("switch", { name: /^启用/ });
    await user.click(enabled);
    expect(enabled).toHaveAttribute("aria-checked", "true");
    expect(await screen.findByText("有未保存的更改")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "保存设置" }));
    await waitFor(() => expect(api.saveVoiceSettings).toHaveBeenCalled());
    const saved = savedSettings(api.saveVoiceSettings);
    expect(saved).toEqual(expect.objectContaining({ enabled: true, provider: "deepseek" }));
    await waitFor(() => expect(screen.queryByText("有未保存的更改")).not.toBeInTheDocument());
    await waitFor(() =>
      expect(feedbackShown(notifications, "success", /保存/) || /已保存|保存成功/.test(bodyText())).toBe(true),
    );
    cleanup();
    api.loadVoiceSettings.mockResolvedValue(settingsWith({ enabled: true, provider: "deepseek" }));
    renderVoicePage();
    expect(await screen.findByRole("switch", { name: /^启用/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByLabelText(/本地 Whisper 模型/)).not.toBeInTheDocument();
  });

  it("AC-5 服务状态显示已配置含模型、尚未配置含 problem、检查中文案", async () => {
    renderVoicePage();
    await screen.findByRole("tab", { name: "输入" });
    await waitFor(() => expect(bodyText()).toMatch(/已配置\s*·\s*deepseek-flash/));
    cleanup();
    api.getVoiceProviderStatus.mockResolvedValue({
      ready: false,
      model: "",
      problem: "尚未配置 DeepSeek API Key，请到「设置 → AI 与集成 → 模型服务」填写。",
    });
    api.loadVoiceSettings.mockResolvedValue(settingsWith({ enabled: true }));
    renderVoicePage();
    await waitFor(() => expect(bodyText()).toContain("尚未配置"));
    expect(bodyText()).toContain("尚未配置 DeepSeek API Key");
    cleanup();
    api.getVoiceProviderStatus.mockImplementation(() => new Promise<never>(() => {}));
    renderVoicePage();
    expect(await screen.findByText("正在检查配置")).toBeVisible();
  });

  it("AC-5 刷新按钮调用服务状态查询，模型服务链接指向原路由", async () => {
    const user = userEvent.setup();
    renderVoicePage();
    await screen.findByRole("tab", { name: "输入" });
    await waitFor(() => expect(api.getVoiceProviderStatus).toHaveBeenCalled());
    const before = api.getVoiceProviderStatus.mock.calls.length;
    const refresh = screen
      .getAllByRole("button")
      .find((button) => /刷新/.test(`${button.getAttribute("aria-label") ?? ""}${button.textContent ?? ""}`));
    expect(refresh).toBeTruthy();
    await user.click(refresh!);
    await waitFor(() => expect(api.getVoiceProviderStatus.mock.calls.length).toBeGreaterThan(before));
    const link = screen.getByRole("link", { name: /打开模型服务设置/ });
    expect(link).toHaveAttribute("href", "/settings/ai?tab=automation");
  });

  it("AC-5 启用且服务未就绪时禁止保存并显示原因", async () => {
    api.getVoiceProviderStatus.mockResolvedValue({
      ready: false,
      model: "deepseek-flash",
      problem: "尚未配置 DeepSeek API Key，请到「设置 → AI 与集成 → 模型服务」填写。",
    });
    const user = userEvent.setup();
    renderVoicePage();
    await screen.findByText(/尚未配置 DeepSeek API Key/);
    await user.click(screen.getByRole("switch", { name: /^启用/ }));
    expect(await screen.findByRole("button", { name: "保存设置" })).toBeDisabled();
  });

  it("AC-5 未启用与 recording/recognizing/polishing 进行中时重新准备麦克风禁用", async () => {
    const disabled = renderVoicePage();
    const idleReprepare = await screen.findByRole("button", { name: "重新准备麦克风" });
    await waitFor(() => expect(idleReprepare).toBeDisabled());
    expect(idleReprepare).toBeVisible();
    disabled.unmount();
    cleanup();

    api.loadVoiceSettings.mockResolvedValue(settingsWith({ enabled: true, provider: "deepseek" }));
    const phaseLabels: Array<[string, string]> = [
      ["recording", "正在聆听"],
      ["recognizing", "DeepSeek 正在转写"],
      ["polishing", "DeepSeek 正在整理"],
    ];
    for (const [phase, label] of phaseLabels) {
      api.getVoiceStatus.mockResolvedValue(statusWith({ phase, recorder_ready: true }));
      const view = renderVoicePage();
      const reprepare = await screen.findByRole("button", { name: "重新准备麦克风" });
      await waitFor(() => expect(bodyText()).toContain(label));
      expect(reprepare).toBeVisible();
      expect(reprepare).toBeDisabled();
      view.unmount();
      cleanup();
    }
  });

  it("AC-5 重新准备麦克风在 preparing 与未保存时禁用，失败后点击触发保存重载", async () => {
    api.loadVoiceSettings.mockResolvedValue(settingsWith({ enabled: true, provider: "deepseek" }));
    api.getVoiceStatus.mockResolvedValue(statusWith({ phase: "preparing", recorder_ready: false }));
    const user = userEvent.setup();
    renderVoicePage();
    await waitFor(() => expect(screen.getByText("正在准备麦克风")).toBeVisible());
    const reprepare = await screen.findByRole("button", { name: "重新准备麦克风" });
    expect(reprepare).toBeDisabled();
    api.getVoiceStatus.mockResolvedValue(
      statusWith({ phase: "failed", recorder_ready: false, error: "麦克风准备失败" }),
    );
    await waitFor(() => expect(screen.getByText("麦克风准备失败")).toBeVisible(), { timeout: 2000 });
    const enabled = screen.getByRole("switch", { name: /^启用/ });
    await user.click(enabled);
    expect(reprepare).toBeDisabled();
    await user.click(enabled);
    await waitFor(() => expect(reprepare).toBeEnabled());
    await user.click(reprepare);
    await waitFor(() => expect(api.saveVoiceSettings).toHaveBeenCalled());
    expect(savedSettings(api.saveVoiceSettings)).toEqual(
      expect.objectContaining({ enabled: true, provider: "deepseek" }),
    );
  });
});

describe("运行状态与位置保护", () => {
  it("AC-6 位置保护简短状态按组合显示，详细说明在 HelpTooltip 而非卡片正文", async () => {
    api.loadVoiceSettings.mockResolvedValue(settingsWith({ enabled: true }));
    api.getVoiceStatus.mockResolvedValue(
      statusWith({
        phase: "idle",
        executable: "Code.exe",
        scene: "code",
        context_available: true,
        position_guard: true,
      }),
    );
    const user = userEvent.setup();
    renderVoicePage();
    await screen.findByRole("tab", { name: "输入" });
    await waitFor(() => {
      expect(bodyText()).toMatch(/已读取附近文本/);
      expect(bodyText()).toMatch(/已保护/);
    });
    expect(bodyText()).not.toMatch(/位置核对.*本机/);
    expect(bodyText()).not.toMatch(/等待期间请保持输入位置/);
    const trigger = screen
      .getAllByRole("button")
      .find((button) => /位置|保护/.test(button.getAttribute("aria-label") ?? ""));
    expect(trigger).toBeTruthy();
    await user.hover(trigger!);
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip).toHaveTextContent(/本机/);
    expect(tooltip).toHaveTextContent(/DeepSeek/);
    expect(tooltip).toHaveTextContent(/不会自动检测同框光标移动/);
  });

  it("AC-6 位置保护显示仅焦点检查与未检查", async () => {
    api.loadVoiceSettings.mockResolvedValue(settingsWith({ enabled: true }));
    api.getVoiceStatus.mockResolvedValue(
      statusWith({ phase: "idle", executable: "Code.exe", position_guard: false, context_available: false }),
    );
    const first = renderVoicePage();
    await screen.findByRole("tab", { name: "输入" });
    await waitFor(() => expect(bodyText()).toMatch(/仅焦点检查/));
    first.unmount();
    api.getVoiceStatus.mockResolvedValue(
      statusWith({ phase: "idle", executable: "", position_guard: false, context_available: false }),
    );
    renderVoicePage();
    await screen.findByRole("tab", { name: "输入" });
    await waitFor(() => expect(bodyText()).toMatch(/未检查/));
  });

  it.each([
    [
      "已配置设备与就绪",
      "Microphone",
      statusWith({ phase: "idle", recorder_ready: true }),
      /Microphone/,
      /(?<!未)就绪/,
    ],
    ["准备中", null, statusWith({ phase: "preparing", recorder_ready: false }), /系统默认设备/, /准备中/],
    ["未就绪", null, statusWith({ phase: "failed", recorder_ready: false }), /系统默认设备/, /未就绪/],
  ])("AC-6 麦克风行显示设备与状态：%s", async (_, microphone, status, devicePattern, statePattern) => {
    api.loadVoiceSettings.mockResolvedValue(settingsWith({ enabled: true, microphone: microphone as string | null }));
    api.getVoiceStatus.mockResolvedValue(status);
    renderVoicePage();
    await screen.findByRole("tab", { name: "输入" });
    await waitFor(() => {
      expect(bodyText()).toMatch(devicePattern);
      expect(bodyText()).toMatch(statePattern);
    });
  });
});

describe("最近结果", () => {
  it("AC-7 无 text 显示还没有结果空态且无复制按钮，有 text 只读展示并可复制", async () => {
    const user = userEvent.setup();
    renderVoicePage();
    await screen.findByRole("tab", { name: "输入" });
    expect(await screen.findByText("还没有结果")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^复制/ })).not.toBeInTheDocument();

    const writeText = installClipboard();
    api.getVoiceStatus.mockResolvedValue(
      statusWith({
        phase: "ready",
        text: "整理结果",
        raw_text: "原转写",
        delivery_state: "sent",
      }),
    );
    renderVoicePage();
    await screen.findByRole("tab", { name: "输入" });
    expect(await screen.findByText("最近结果")).toBeVisible();
    const result = await screen.findByDisplayValue("整理结果");
    expect(result).toHaveAttribute("readonly");
    const resultRegion = screen
      .getAllByRole("region", { name: "最近结果" })
      .find((region) => within(region).queryByDisplayValue("整理结果"));
    expect(resultRegion).toBeDefined();
    const resultHeading = within(resultRegion!).getByRole("heading", { name: "最近结果" });
    expect(resultHeading).toBeVisible();
    expect(resultRegion).toHaveAttribute("aria-label", textOf(resultHeading));
    expect(bodyText()).toContain("已发送到原位置，请核对目标");
    const copyButton = screen.getByRole("button", { name: /^复制/ });
    await user.click(copyButton);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("整理结果"));
    await waitFor(() => expect(bodyText()).toMatch(/已复制/));
    await user.click(screen.getByText("查看原始转写"));
    expect(screen.getByText("原转写")).toBeVisible();
  });

  it("AC-7 复制失败显示错误", async () => {
    api.getVoiceStatus.mockResolvedValue(statusWith({ phase: "ready", text: "结果", raw_text: null }));
    const user = userEvent.setup();
    const writeText = installClipboard();
    writeText.mockRejectedValueOnce(new Error("denied"));
    renderVoicePage();
    await screen.findByRole("tab", { name: "输入" });
    const copyButton = await screen.findByRole("button", { name: /^复制/ });
    await user.click(copyButton);
    await waitFor(() => expect(bodyText()).toMatch(/复制失败|复制.*失败/));
  });

  it.each([
    ["sent", "已发送到原位置，请核对目标"],
    ["copied", "已复制到剪贴板，尚未写入"],
    ["", "未写入，可复制后手动粘贴"],
    ["blocked", "未写入，可复制后手动粘贴"],
  ])("AC-7 交付状态 %s 显示 %s", async (deliveryState, copy) => {
    api.getVoiceStatus.mockResolvedValue(
      statusWith({ phase: "ready", text: "结果", raw_text: null, delivery_state: deliveryState as never }),
    );
    renderVoicePage();
    await screen.findByRole("tab", { name: "输入" });
    await waitFor(() => expect(bodyText()).toContain(copy));
  });

  it("AC-7 raw_text 与结果不同时提供查看原始转写，相同时不提供", async () => {
    api.getVoiceStatus.mockResolvedValue(statusWith({ phase: "ready", text: "同一文本", raw_text: "同一文本" }));
    const first = renderVoicePage();
    await screen.findByRole("tab", { name: "输入" });
    await waitFor(() => expect(screen.getByDisplayValue("同一文本")).toBeVisible());
    expect(screen.queryByText("查看原始转写")).not.toBeInTheDocument();
    first.unmount();
    api.getVoiceStatus.mockResolvedValue(statusWith({ phase: "ready", text: "整理结果", raw_text: "原转写" }));
    renderVoicePage();
    await screen.findByRole("tab", { name: "输入" });
    expect(await screen.findByText("查看原始转写")).toBeVisible();
  });
});

describe("全部字段可编辑与保存", () => {
  it("AC-17 生成、替换、应用规则覆盖、预录与历史等字段全部可编辑并保存，provider 固定 deepseek", async () => {
    const user = userEvent.setup();
    api.getVoiceDevices.mockResolvedValue([
      { id: "mic-1", name: "Microphone", device_type: "麦克风", interface_type: "USB" },
    ]);
    renderVoicePage();
    await screen.findByRole("tab", { name: "输入" });
    await user.click(screen.getByRole("switch", { name: /^启用/ }));

    await openTab(user, "设置");
    const deviceCard = cardOf("输入设备");
    const mic = within(deviceCard).getByRole("combobox", { name: /麦克风/ });
    await user.click(mic);
    await user.click(await screen.findByRole("option", { name: /Microphone/ }));
    await user.click(within(deviceCard).getByRole("switch", { name: "智能整理" }));
    await user.click(within(deviceCard).getByRole("switch", { name: "预录缓冲" }));
    const contextCard = cardOf("上下文与写入");
    await user.click(within(contextCard).getByRole("switch", { name: "读取局部上下文" }));
    await user.click(within(contextCard).getByRole("switch", { name: "使用剪贴板粘贴" }));

    await openTab(user, "词典与规则");
    const dictionaryCard = cardOf("个人词典");
    await user.type(inputFor(dictionaryCard, /术语/), "Tauri");
    await user.click(within(dictionaryCard).getByRole("button", { name: "添加术语" }));
    const replacementCard = cardOf("词语替换");
    await user.type(inputFor(replacementCard, /原词/), "涛里");
    await user.type(inputFor(replacementCard, /替换词|目标/), "Tauri");
    await user.click(within(replacementCard).getByRole("button", { name: "添加替换" }));
    await user.type(within(replacementCard).getByPlaceholderText("全部应用；填进程文件名可限定范围"), "Code.exe");
    await user.click(within(replacementCard).getByRole("switch", { name: /完整词匹配/ }));
    const rulesCard = cardOf("应用规则");
    await user.click(within(rulesCard).getAllByRole("button", { name: "添加规则" })[0]);
    await user.type(inputFor(rulesCard, /进程/), "Code.exe");
    await user.click(within(rulesCard).getByRole("combobox", { name: /场景/ }));
    await user.click(await screen.findByRole("option", { name: "代码" }));
    const expand = within(rulesCard)
      .getAllByRole("button")
      .find((button) => /覆盖|展开/.test(`${button.getAttribute("aria-label") ?? ""}${button.textContent ?? ""}`));
    if (expand) await user.click(expand);
    else await user.click(rulesCard.querySelector("summary") as HTMLElement);
    await user.click(within(rulesCard).getByRole("combobox", { name: /写入方式/ }));
    await user.click(await screen.findByRole("option", { name: "Ctrl+Shift+V 粘贴" }));
    await user.click(within(rulesCard).getByRole("combobox", { name: /局部上下文/ }));
    await user.click(await screen.findByRole("option", { name: "禁用" }));
    await user.click(within(rulesCard).getByRole("combobox", { name: /智能整理/ }));
    await user.click(await screen.findByRole("option", { name: "启用" }));

    await openTab(user, "听写历史");
    await user.click(await screen.findByRole("switch", { name: "保存听写历史" }));

    await user.click(screen.getByRole("button", { name: "保存设置" }));
    await waitFor(() => expect(api.saveVoiceSettings).toHaveBeenCalled());
    const saved: VoiceSettings = savedSettings(api.saveVoiceSettings);
    expect(saved).toEqual(
      expect.objectContaining({
        provider: "deepseek",
        enabled: true,
        microphone: "Microphone",
        microphone_id: "mic-1",
        polish: true,
        pre_roll_enabled: true,
        read_context: true,
        clipboard_delivery: true,
        save_history: true,
        vocabulary: ["Tauri"],
        replacements: [{ from: "涛里", to: "Tauri", executable: "Code.exe", word_boundary: true }],
        app_rules: [
          expect.objectContaining({
            executable: "Code.exe",
            scene: "code",
            delivery: "ctrl_shift_v",
            read_context: false,
            polish: true,
          }),
        ],
      }),
    );
    await waitFor(() => expect(screen.queryByText("有未保存的更改")).not.toBeInTheDocument());
  });
});

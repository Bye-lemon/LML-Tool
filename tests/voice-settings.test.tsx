import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  baseVoiceSettings,
  baseVoiceStatus,
  cardOf,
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

async function openSettings(user: ReturnType<typeof userEvent.setup>) {
  await openTab(user, "设置");
  await screen.findByText("输入设备");
}

describe("设置布局与控件（AC-14）", () => {
  it("AC-14 输入设备与上下文与写入两张卡片、四个开关、完整说明与 Esc 用量行", async () => {
    const user = userEvent.setup();
    renderVoicePage();
    await openSettings(user);
    const deviceCard = cardOf("输入设备");
    const contextCard = cardOf("上下文与写入");
    expect(deviceCard.querySelector("select")).toBeNull();
    expect(within(deviceCard).getByRole("combobox", { name: /麦克风/ })).toHaveTextContent("系统默认设备");
    for (const name of ["智能整理", "预录缓冲"]) {
      const toggle = within(deviceCard).getByRole("switch", { name });
      expect(toggle).toHaveAttribute("aria-checked", "false");
    }
    for (const name of ["读取局部上下文", "使用剪贴板粘贴"]) {
      const toggle = within(contextCard).getByRole("switch", { name });
      expect(toggle).toHaveAttribute("aria-checked", "false");
    }
    const deviceText = textOf(deviceCard);
    expect(deviceText).toMatch(/由 DeepSeek 补标点、整理段落/);
    expect(deviceText).toMatch(/代码与终端保留原转写/);
    expect(deviceText).toMatch(/保持麦克风采集/);
    expect(deviceText).toMatch(/补全开口瞬间/);
    const contextText = textOf(contextCard);
    expect(contextText).toMatch(/读取光标附近的文本/);
    expect(contextText).toMatch(/局部文本与转写会发送给 DeepSeek/);
    expect(contextText).toMatch(/密码控件不读取/);
    expect(contextText).toMatch(/覆盖系统剪贴板并保留结果/);
    expect(contextText).toMatch(/多行结果需要此方式/);
    expect(contextText).toMatch(/终端中的多行结果只保留供核对/);
    expect(contextText).toMatch(/Esc 只停止本地任务/);
    expect(contextText).toMatch(/已发送的请求仍可能计费/);
    expect(contextText).toMatch(/失败不自动重试/);
    const diagnostics = screen.getByText("阶段耗时与诊断");
    expect(diagnostics).toBeVisible();
    expect(deviceCard.compareDocumentPosition(diagnostics) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(contextCard.compareDocumentPosition(diagnostics) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("AC-14 宽容器结构：输入设备与上下文与写入在同一两列等高容器，诊断卡片在其后整宽", async () => {
    const user = userEvent.setup();
    renderVoicePage();
    await openSettings(user);
    const deviceCard = cardOf("输入设备");
    const contextCard = cardOf("上下文与写入");
    const columns = deviceCard.parentElement as HTMLElement;
    expect(columns).toBe(contextCard.parentElement);
    expect(columns.className).toContain("responsive-panels");
    expect(columns.className).toContain("items-stretch");
    expect(deviceCard.className).toContain("flex");
    expect(contextCard.className).toContain("flex");
    const diagnosticsCard = screen.getByRole("region", { name: "诊断" });
    expect(columns.contains(diagnosticsCard)).toBe(false);
    expect(columns.compareDocumentPosition(diagnosticsCard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(diagnosticsCard).getByText("阶段耗时与诊断")).toBeVisible();
  });

  it("AC-14 语种自动识别说明位于卡片标题 HelpTooltip，不单独占一行", async () => {
    const user = userEvent.setup();
    renderVoicePage();
    await openSettings(user);
    const deviceCard = cardOf("输入设备");
    expect(textOf(deviceCard)).not.toMatch(/识别语种|自动检测/);
    const trigger = within(deviceCard)
      .getAllByRole("button")
      .find((button) => /输入设备|语种|说明/.test(button.getAttribute("aria-label") ?? ""));
    expect(trigger).toBeTruthy();
    await user.hover(trigger!);
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip).toHaveTextContent(/语种|自动/);
  });

  it("AC-14 麦克风使用共享 Select，包含系统默认、设备提示与不可用已保存设备，可保存", async () => {
    api.loadVoiceSettings.mockResolvedValue(settingsWith({ microphone: "Old Mic", microphone_id: "old-id" }));
    api.getVoiceDevices.mockResolvedValue([
      { id: "mic-1", name: "Microphone", device_type: "耳机麦克风", interface_type: "USB" },
    ]);
    const user = userEvent.setup();
    renderVoicePage();
    await openSettings(user);
    const deviceCard = cardOf("输入设备");
    const mic = within(deviceCard).getByRole("combobox", { name: /麦克风/ });
    expect(mic).toHaveTextContent(/Old Mic/);
    await user.click(mic);
    const options = await screen.findAllByRole("option");
    const labels = options.map((option) => option.textContent ?? "");
    expect(labels.some((label) => label.includes("系统默认设备"))).toBe(true);
    expect(labels.some((label) => label.includes("Microphone") && label.includes("USB"))).toBe(true);
    expect(labels.some((label) => label.includes("Old Mic"))).toBe(true);
    await user.click(options.find((option) => option.textContent?.includes("Microphone"))!);
    expect(await screen.findByText("有未保存的更改")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "保存设置" }));
    await waitFor(() => expect(api.saveVoiceSettings).toHaveBeenCalled());
    expect(savedSettings(api.saveVoiceSettings)).toEqual(
      expect.objectContaining({
        microphone: "Microphone",
        microphone_id: "mic-1",
        provider: "deepseek",
      }),
    );
  });

  it("AC-14 设备选项显示非麦克风设备类型与接口提示", async () => {
    api.getVoiceDevices.mockResolvedValue([
      { id: "hs-1", name: "Headset", device_type: "耳麦", interface_type: "USB" },
      { id: "mic-2", name: "Built-in", device_type: "麦克风", interface_type: "内置" },
    ]);
    const user = userEvent.setup();
    renderVoicePage();
    await openSettings(user);
    const deviceCard = cardOf("输入设备");
    await user.click(within(deviceCard).getByRole("combobox", { name: /麦克风/ }));
    const options = await screen.findAllByRole("option");
    const labels = options.map((option) => option.textContent ?? "");
    const headset = labels.find((label) => label.includes("Headset"));
    expect(headset).toBeDefined();
    expect(headset).toContain("耳麦");
    expect(headset).toContain("USB");
    const builtIn = labels.find((label) => label.includes("Built-in"));
    expect(builtIn).toBeDefined();
    expect(builtIn).toContain("内置");
  });

  it("AC-14 设备读取失败就地提示且不阻塞其它设置区块", async () => {
    api.getVoiceDevices.mockRejectedValue(new Error("无法读取音频设备"));
    const user = userEvent.setup();
    renderVoicePage();
    await openSettings(user);
    const deviceCard = cardOf("输入设备");
    expect(await within(deviceCard).findByRole("alert")).toHaveTextContent("无法读取音频设备");
    const contextCard = cardOf("上下文与写入");
    expect(within(contextCard).getByRole("switch", { name: "读取局部上下文" })).toBeVisible();
  });
});

describe("阶段耗时与诊断（AC-14）", () => {
  it("AC-14 诊断 details 默认折叠，展开后显示说明、空值—、记录次数、超时说明与禁用的复制按钮", async () => {
    const user = userEvent.setup();
    renderVoicePage();
    await openSettings(user);
    const summary = screen.getByText("阶段耗时与诊断");
    const details = summary.closest("details");
    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute("open");
    await user.click(summary);
    expect(details).toHaveAttribute("open");
    const scope = details as HTMLElement;
    expect(textOf(scope)).toMatch(/仅本次运行内保留最近 100 次/);
    expect(textOf(scope)).toMatch(/不保存录音、正文或上下文/);
    expect(textOf(scope)).toMatch(/长按确认后计时/);
    expect(textOf(scope)).toMatch(/已记录\D*0/);
    expect(textOf(scope)).toMatch(/—/);
    expect(textOf(scope)).toMatch(/超时|90/);
    expect(within(scope).getByRole("button", { name: "复制诊断数据" })).toBeDisabled();
  });

  it("AC-14 / AC-16 有诊断数据时显示耗时与次数，复制成功就地反馈且不跨卡片共用", async () => {
    api.getVoiceStatus.mockResolvedValue(
      statusWith({
        timings: { capture_start_ms: 120, transcribe_ms: 340 },
        diagnostics: [{ timings: { capture_start_ms: 120, transcribe_ms: 340 }, outcome: "sent" }],
      }),
    );
    const user = userEvent.setup();
    const writeText = installClipboard();
    renderVoicePage();
    await openSettings(user);
    const summary = screen.getByText("阶段耗时与诊断");
    await user.click(summary);
    const scope = summary.closest("details") as HTMLElement;
    expect(textOf(scope)).toMatch(/已记录\D*1/);
    expect(textOf(scope)).toMatch(/120/);
    expect(textOf(scope)).toMatch(/340/);
    const copyButton = within(scope).getByRole("button", { name: "复制诊断数据" });
    expect(copyButton).toBeEnabled();
    await user.click(copyButton);
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    const copied = writeText.mock.calls[0]?.[0] as string;
    expect(copied).toMatch(/diagnostics|sent/);
    await waitFor(() => expect(textOf(scope)).toMatch(/已复制|复制成功/));
    await openTab(user, "输入");
    expect(screen.queryByText(/已复制/)).not.toBeInTheDocument();
  });
});

describe("设置加载与错误（AC-16）", () => {
  it("AC-16 设置读取中显示页头与统一加载指示，不使用脉冲卡片", async () => {
    api.loadVoiceSettings.mockImplementation(() => new Promise<never>(() => {}));
    renderVoicePage();
    expect(screen.getByRole("heading", { name: "智能输入法" })).toBeVisible();
    await waitFor(() =>
      expect(screen.getAllByRole("status").some((element) => /读取|加载/.test(element.textContent ?? ""))).toBe(true),
    );
    expect(document.querySelector(".fluent-card[class*='animate-pulse']")).toBeNull();
  });

  it("AC-16 设置读取失败显示原因与重新读取，重试后进入页面", async () => {
    api.loadVoiceSettings
      .mockRejectedValueOnce(new Error("无法读取输入设置"))
      .mockResolvedValueOnce({ ...baseVoiceSettings });
    const user = userEvent.setup();
    renderVoicePage();
    expect(await screen.findByText("无法读取输入设置")).toBeVisible();
    const retry = screen.getByRole("button", { name: "重新读取" });
    await user.click(retry);
    await waitFor(() => expect(api.loadVoiceSettings).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("tab", { name: "输入" })).toBeVisible();
  });
});

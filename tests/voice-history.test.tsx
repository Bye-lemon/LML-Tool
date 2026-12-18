import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { VoiceCorrectionSuggestion, VoiceHistoryEntry } from "@/lib/voice-input";
import {
  baseVoiceSettings,
  baseVoiceStatus,
  bodyText,
  feedbackShown,
  makeHistoryEntry,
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

beforeEach(() => {
  vi.resetAllMocks();
  api.loadVoiceSettings.mockResolvedValue({ ...baseVoiceSettings });
  api.getVoiceDevices.mockResolvedValue(sampleDevices);
  api.getVoiceStatus.mockResolvedValue({ ...baseVoiceStatus });
  api.getVoiceProviderStatus.mockResolvedValue({ ...readyProvider });
  api.saveVoiceSettings.mockResolvedValue(undefined);
  api.cancelVoiceInput.mockResolvedValue(undefined);
  api.listVoiceHistory.mockResolvedValue([]);
  api.correctVoiceHistory.mockResolvedValue(undefined);
  api.deleteVoiceHistory.mockResolvedValue(undefined);
  api.clearVoiceHistory.mockResolvedValue(undefined);
  api.getVoiceCorrectionSuggestions.mockResolvedValue([]);
});

afterEach(cleanup);

async function openHistory(user: ReturnType<typeof userEvent.setup>) {
  await openTab(user, "听写历史");
  await screen.findByRole("switch", { name: "保存听写历史" });
}

async function selectEntry(user: ReturnType<typeof userEvent.setup>, text: string) {
  const matches = await screen.findAllByText(text);
  await user.click(matches[0]);
}

describe("听写历史头部与开关", () => {
  it("AC-11 历史头部含保存开关、帮助、n/200 计数与清空按钮，改动计入全局未保存", async () => {
    api.listVoiceHistory.mockResolvedValue([makeHistoryEntry({ id: "h1" })]);
    const user = userEvent.setup();
    renderVoicePage();
    await openHistory(user);
    const saveHistory = screen.getByRole("switch", { name: "保存听写历史" });
    expect(saveHistory).toHaveAttribute("aria-checked", "false");
    expect(bodyText()).toContain("1 / 200 条");
    const help = screen
      .getAllByRole("button")
      .find((button) => /历史|保存/.test(button.getAttribute("aria-label") ?? ""));
    expect(help).toBeTruthy();
    await user.hover(help!);
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip).toHaveTextContent(/本机/);
    expect(tooltip).toHaveTextContent(/不保存音频/);
    expect(tooltip).toHaveTextContent(/不上传/);
    expect(bodyText()).not.toMatch(/点击页面上方|需点击.*保存设置|保存设置.*生效/);
    await user.click(saveHistory);
    expect(saveHistory).toHaveAttribute("aria-checked", "true");
    expect(await screen.findByText("有未保存的更改")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "保存设置" }));
    await waitFor(() => expect(api.saveVoiceSettings).toHaveBeenCalled());
    expect(savedSettings(api.saveVoiceSettings)).toEqual(
      expect.objectContaining({ save_history: true, provider: "deepseek" }),
    );
    await waitFor(() => expect(screen.queryByText("有未保存的更改")).not.toBeInTheDocument());
  });

  it("AC-11 清空历史二次确认，确认调用并重置选中，取消不调用", async () => {
    const first = makeHistoryEntry({
      id: "h1",
      executable: "One.exe",
      raw_text: "第一条内容。",
      polished_text: "第一条内容。",
      delivered_text: "第一条内容。",
      final_text: "第一条内容。",
    });
    const second = makeHistoryEntry({
      id: "h2",
      executable: "Two.exe",
      raw_text: "第二条内容。",
      polished_text: "第二条内容。",
      delivered_text: "第二条内容。",
      final_text: "第二条内容。",
    });
    api.listVoiceHistory.mockResolvedValue([first, second]);
    const user = userEvent.setup();
    renderVoicePage();
    await openHistory(user);
    expect(bodyText()).toContain("2 / 200 条");
    const clearButton = screen.getByRole("button", { name: "清空历史" });
    expect(clearButton).toBeEnabled();
    await selectEntry(user, "One.exe");
    expect(await screen.findByLabelText("最终文本")).toBeVisible();
    await user.click(clearButton);
    let dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(api.clearVoiceHistory).not.toHaveBeenCalled();
    await user.click(clearButton);
    dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: /^清空/ }));
    await waitFor(() => expect(api.clearVoiceHistory).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.getByText("0 / 200 条")).toBeVisible());
    expect(screen.getByText("从左侧选择一条记录查看和修正")).toBeVisible();
    expect(await screen.findByText(/还没有.*记录/)).toBeVisible();
    expect(document.querySelector("blockquote")).toBeNull();
  });
});

describe("听写历史主从布局与详情", () => {
  it("AC-12 点击列表选中显示详情，字段按差异显示，最终文本可编辑计数且无页底说明行", async () => {
    const timestamp = new Date(2026, 5, 1, 9, 5).getTime();
    const entry = makeHistoryEntry({
      id: "h1",
      created_at: timestamp,
      executable: "Code.exe",
      raw_text: "原始",
      polished_text: "整理",
      delivered_text: "自动",
      final_text: "最终",
    });
    api.listVoiceHistory.mockResolvedValue([entry]);
    const user = userEvent.setup();
    renderVoicePage();
    await openHistory(user);
    expect(screen.getByText("从左侧选择一条记录查看和修正")).toBeVisible();
    expect(screen.queryByRole("button", { name: "查看与修正" })).not.toBeInTheDocument();
    const date = new Date(timestamp);
    const time = `${String(date.getMonth() + 1).padStart(2, "0")}/${String(date.getDate()).padStart(2, "0")} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
    expect(bodyText()).toContain(time);
    expect(bodyText()).not.toMatch(/历史与修正只保存在本机/);
    expect(bodyText()).not.toMatch(/候选规则需要再次确认/);
    await selectEntry(user, "最终");
    expect(await screen.findByLabelText("原始转写")).toHaveValue("原始");
    expect(screen.getByLabelText("整理结果")).toHaveValue("整理");
    expect(screen.getByLabelText("自动写入结果")).toHaveValue("自动");
    const finalText = screen.getByLabelText("最终文本");
    expect(finalText).toHaveValue("最终");
    expect(finalText).toHaveAttribute("maxlength", "10000");
    expect(bodyText()).toMatch(/2\s*\/\s*10000/);
    expect(screen.getByRole("button", { name: "保存修正" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "记住这次修正" })).toBeEnabled();
  });

  it("AC-12 整理结果与自动写入结果仅在差异时显示，空原始转写有占位", async () => {
    const same = makeHistoryEntry({
      id: "h1",
      executable: "One.exe",
      raw_text: "同一",
      polished_text: "同一",
      delivered_text: "同一",
      final_text: "同一",
    });
    const other = makeHistoryEntry({
      id: "h2",
      executable: "Two.exe",
      raw_text: "",
      polished_text: "整理",
      delivered_text: "整理",
      final_text: "整理",
    });
    const deliveredOnly = makeHistoryEntry({
      id: "h3",
      executable: "Three.exe",
      raw_text: "原",
      polished_text: "原",
      delivered_text: "自动",
      final_text: "自动",
    });
    api.listVoiceHistory.mockResolvedValue([same, other, deliveredOnly]);
    const user = userEvent.setup();
    renderVoicePage();
    await openHistory(user);
    await selectEntry(user, "One.exe");
    expect(screen.queryByLabelText("整理结果")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("自动写入结果")).not.toBeInTheDocument();
    expect(screen.getByLabelText("原始转写")).toHaveValue("同一");
    await selectEntry(user, "Two.exe");
    expect(await screen.findByLabelText("原始转写")).toHaveValue("（未记录原始转写）");
    expect(screen.getByLabelText("整理结果")).toHaveValue("整理");
    expect(screen.queryByLabelText("自动写入结果")).not.toBeInTheDocument();
    await selectEntry(user, "Three.exe");
    expect(await screen.findByLabelText("原始转写")).toHaveValue("原");
    expect(screen.queryByLabelText("整理结果")).not.toBeInTheDocument();
    expect(screen.getByLabelText("自动写入结果")).toHaveValue("自动");
  });

  it("AC-12 列表项显示未知应用、已修正徽标与 80 字摘要", async () => {
    const long = "摘".repeat(100);
    const entry = makeHistoryEntry({
      id: "h1",
      executable: "",
      raw_text: "原",
      polished_text: "原",
      delivered_text: "自动",
      final_text: long,
    });
    api.listVoiceHistory.mockResolvedValue([entry]);
    renderVoicePage();
    await openTab(userEvent.setup(), "听写历史");
    await screen.findByRole("switch", { name: "保存听写历史" });
    expect(bodyText()).toContain("未知应用");
    expect(await screen.findByText("已修正")).toBeVisible();
    expect(bodyText()).toContain("摘".repeat(80));
    expect(bodyText()).not.toContain(long);
  });

  it("AC-12 / AC-15 历史列表的具名滚动区把 tabIndex 与焦点样式放在 scroll-area-viewport，页面不因记录变长而撑高", async () => {
    const entries = Array.from({ length: 60 }, (_, index) =>
      makeHistoryEntry({
        id: `h${index}`,
        executable: `App${index}.exe`,
        raw_text: `原文${index}`,
        polished_text: `原文${index}`,
        delivered_text: `原文${index}`,
        final_text: `内容${index}`,
      }),
    );
    api.listVoiceHistory.mockResolvedValue(entries);
    const user = userEvent.setup();
    renderVoicePage();
    await openHistory(user);
    const region = await screen.findByRole("region", { name: "听写历史记录列表" });
    expect(region).toHaveAttribute("data-slot", "scroll-area-viewport");
    expect(region).toHaveAttribute("tabindex", "0");
    expect(region.className).toContain("focus-windows");
    expect(region.className).toContain("focus-visible:outline-2");
    region.focus();
    expect(region).toHaveFocus();
    const root = region.closest('[data-slot="scroll-area"]') as HTMLElement;
    expect(root).not.toBeNull();
    expect(root).not.toHaveAttribute("role");
    expect(root).not.toHaveAttribute("tabindex");
    expect(root.className).toContain("overflow-hidden");
    expect(root.className).not.toContain("focus-windows");
    expect(root.className).not.toContain("focus-visible:outline-2");
    // 有界高度：固定在卡片内的 rem 高度，不使用视口 vh 硬编码，60 条记录全部位于滚动区内
    expect(root.className.split(/\s+/)).toContain("h-[24rem]");
    expect(root.className).not.toMatch(/\d+vh\b/);
    expect(within(region).getByText("App0.exe")).toBeVisible();
    expect(within(region).getByText("App59.exe")).toBeVisible();
  });

  it("AC-12 选中记录带 aria-current 与不只靠颜色的可见图标标记", async () => {
    const first = makeHistoryEntry({
      id: "h1",
      executable: "One.exe",
      raw_text: "一",
      polished_text: "一",
      delivered_text: "一",
      final_text: "一",
    });
    const second = makeHistoryEntry({
      id: "h2",
      executable: "Two.exe",
      raw_text: "二",
      polished_text: "二",
      delivered_text: "二",
      final_text: "二",
    });
    api.listVoiceHistory.mockResolvedValue([first, second]);
    const user = userEvent.setup();
    renderVoicePage();
    await openHistory(user);
    const region = await screen.findByRole("region", { name: "听写历史记录列表" });
    const rowOne = within(region).getByRole("button", { name: /One\.exe/ });
    const rowTwo = within(region).getByRole("button", { name: /Two\.exe/ });
    expect(rowOne).not.toHaveAttribute("aria-current");
    expect(rowOne.querySelector(".fluent-icon")).toBeNull();
    await user.click(rowOne);
    await waitFor(() => expect(rowOne).toHaveAttribute("aria-current", "true"));
    expect(rowTwo).not.toHaveAttribute("aria-current");
    expect(rowOne.querySelector(".fluent-icon")).not.toBeNull();
    expect(rowTwo.querySelector(".fluent-icon")).toBeNull();
    await user.click(rowTwo);
    await waitFor(() => expect(rowTwo).toHaveAttribute("aria-current", "true"));
    expect(rowOne).not.toHaveAttribute("aria-current");
    expect(rowTwo.querySelector(".fluent-icon")).not.toBeNull();
    expect(rowOne.querySelector(".fluent-icon")).toBeNull();
  });

  it("AC-12 窄布局选中记录后聚焦并滚动详情区，宽布局不移动焦点", async () => {
    api.listVoiceHistory.mockResolvedValue([
      makeHistoryEntry({
        id: "h1",
        executable: "Code.exe",
        raw_text: "第一条",
        polished_text: "第一条",
        delivered_text: "第一条",
        final_text: "第一条",
      }),
    ]);
    const user = userEvent.setup();
    const scrollSpy = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    try {
      renderVoicePage();
      await openHistory(user);
      await waitFor(() => expect(document.querySelector('[data-layout="vertical"]')).not.toBeNull());
      await selectEntry(user, "第一条");
      const detail = await screen.findByRole("region", { name: "听写记录详情" });
      expect(detail).toHaveAttribute("tabindex", "-1");
      await waitFor(() => expect(detail).toHaveFocus());
      expect(scrollSpy).toHaveBeenCalled();
      cleanup();
      scrollSpy.mockClear();

      HTMLElement.prototype.getBoundingClientRect = function () {
        return {
          width: 1000,
          height: 600,
          top: 0,
          left: 0,
          right: 1000,
          bottom: 600,
          x: 0,
          y: 0,
          toJSON() {},
        } as DOMRect;
      };
      renderVoicePage();
      await openHistory(user);
      await waitFor(() => expect(document.querySelector('[data-layout="horizontal"]')).not.toBeNull());
      HTMLElement.prototype.getBoundingClientRect = originalRect;
      await selectEntry(user, "第一条");
      expect(await screen.findByLabelText("最终文本")).toBeVisible();
      expect(screen.getByRole("region", { name: "听写记录详情" })).not.toHaveFocus();
      expect(scrollSpy).not.toHaveBeenCalled();
    } finally {
      HTMLElement.prototype.getBoundingClientRect = originalRect;
      scrollSpy.mockRestore();
    }
  });
});

describe("听写历史加载、错误与空态", () => {
  it("AC-16 历史加载中显示统一加载指示", async () => {
    api.listVoiceHistory.mockImplementation(() => new Promise<never>(() => {}));
    const user = userEvent.setup();
    renderVoicePage();
    await openTab(user, "听写历史");
    await waitFor(() =>
      expect(screen.getAllByRole("status").some((element) => /读取|加载/.test(element.textContent ?? ""))).toBe(true),
    );
  });

  it("AC-16 历史读取失败显示错误并可重试，空记录显示无引文空态且清空禁用", async () => {
    api.listVoiceHistory.mockRejectedValueOnce(new Error("读取历史失败")).mockResolvedValueOnce([]);
    const user = userEvent.setup();
    renderVoicePage();
    await openHistory(user);
    expect(await screen.findByText("读取历史失败")).toBeVisible();
    const retry = screen.getByRole("button", { name: /重试|重新读取/ });
    await user.click(retry);
    await waitFor(() => expect(api.listVoiceHistory).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/还没有.*记录|暂无.*记录|没有.*记录/)).toBeVisible();
    expect(document.querySelector("blockquote")).toBeNull();
    expect(screen.getByText("0 / 200 条")).toBeVisible();
    expect(screen.getByRole("button", { name: "清空历史" })).toBeDisabled();
    expect(bodyText()).toContain("从左侧选择一条记录查看和修正");
  });
});

describe("听写历史修正与记住修正", () => {
  it("AC-13 保存修正仅在有草稿变更且非空时可用，成功更新缓存与草稿并提示", async () => {
    const entry = makeHistoryEntry({ id: "h1" });
    api.listVoiceHistory.mockResolvedValue([entry]);
    api.correctVoiceHistory.mockImplementation(async (id: string, finalText: string) => ({
      ...entry,
      id,
      final_text: finalText,
      corrected_at: 1766000001000,
    }));
    const user = userEvent.setup();
    renderVoicePage();
    await openHistory(user);
    await selectEntry(user, "Code.exe");
    const finalText = screen.getByLabelText("最终文本");
    const saveButton = screen.getByRole("button", { name: "保存修正" });
    expect(saveButton).toBeDisabled();
    expect(screen.getByRole("button", { name: "记住这次修正" })).toBeDisabled();
    await user.clear(finalText);
    expect(saveButton).toBeDisabled();
    await user.type(finalText, "打开Tauri。");
    expect(saveButton).toBeEnabled();
    expect(screen.getByRole("button", { name: "记住这次修正" })).toBeDisabled();
    await user.click(saveButton);
    await waitFor(() => expect(api.correctVoiceHistory).toHaveBeenCalledWith("h1", "打开Tauri。"));
    await waitFor(() =>
      expect(feedbackShown(notifications, "success", /保存|修正/) || /已保存|已更新/.test(bodyText())).toBe(true),
    );
    expect((await screen.findAllByText("已修正")).length).toBeGreaterThan(0);
    expect(finalText).toHaveValue("打开Tauri。");
    expect(screen.getByRole("button", { name: "记住这次修正" })).toBeEnabled();
    expect(api.saveVoiceSettings).not.toHaveBeenCalled();
    expect(api.getVoiceCorrectionSuggestions).not.toHaveBeenCalled();
  });

  it("AC-13 保存修正进行中时保存修正与记住这次修正均禁用，完成后恢复", async () => {
    const entry = makeHistoryEntry({ id: "h1" });
    api.listVoiceHistory.mockResolvedValue([entry]);
    let pendingFinal = "";
    let resolveCorrect: ((updated: VoiceHistoryEntry) => void) | undefined;
    api.correctVoiceHistory.mockImplementation(
      (_id: string, finalText: string) =>
        new Promise<VoiceHistoryEntry>((resolve) => {
          pendingFinal = finalText;
          resolveCorrect = resolve;
        }),
    );
    const user = userEvent.setup();
    renderVoicePage();
    await openHistory(user);
    await selectEntry(user, "Code.exe");
    const finalText = screen.getByLabelText("最终文本");
    await user.clear(finalText);
    await user.type(finalText, "打开Tauri。");
    await user.click(screen.getByRole("button", { name: "保存修正" }));
    await waitFor(() => expect(api.correctVoiceHistory).toHaveBeenCalledWith("h1", "打开Tauri。"));
    await waitFor(() => expect(screen.getByRole("button", { name: "保存中…" })).toBeDisabled());
    expect(screen.getByRole("button", { name: "记住这次修正" })).toBeDisabled();
    resolveCorrect?.({ ...entry, final_text: pendingFinal, corrected_at: 1766000001000 });
    const learn = screen.getByRole("button", { name: "记住这次修正" });
    await waitFor(() => expect(learn).toBeEnabled());
    expect(screen.getByRole("button", { name: "保存修正" })).toBeDisabled();
  });

  it("AC-13 记住这次修正的禁用条件、分析中文案与无差异提示", async () => {
    const emptyEntry = makeHistoryEntry({
      id: "h0",
      executable: "Empty.exe",
      raw_text: "原",
      polished_text: "原",
      delivered_text: "自动",
      final_text: "",
    });
    const entry = makeHistoryEntry({ id: "h1", executable: "Code.exe" });
    api.listVoiceHistory.mockResolvedValue([emptyEntry, entry]);
    api.correctVoiceHistory.mockImplementation(async (id: string, finalText: string) => {
      const base = id === "h0" ? emptyEntry : entry;
      return { ...base, id, final_text: finalText, corrected_at: 1766000001000 };
    });
    let resolveSuggestions: ((value: VoiceCorrectionSuggestion[]) => void) | undefined;
    api.getVoiceCorrectionSuggestions.mockImplementationOnce(
      () =>
        new Promise<VoiceCorrectionSuggestion[]>((resolve) => {
          resolveSuggestions = resolve;
        }),
    );
    const user = userEvent.setup();
    renderVoicePage();
    await openHistory(user);
    await selectEntry(user, "Empty.exe");
    expect(screen.getByRole("button", { name: "记住这次修正" })).toBeDisabled();
    await selectEntry(user, "Code.exe");
    expect(screen.getByRole("button", { name: "记住这次修正" })).toBeDisabled();
    const finalText = await screen.findByLabelText("最终文本");
    await user.clear(finalText);
    await user.type(finalText, "打开Tauri。");
    await user.click(screen.getByRole("button", { name: "保存修正" }));
    await screen.findAllByText("已修正");
    const learn = screen.getByRole("button", { name: "记住这次修正" });
    await waitFor(() => expect(learn).toBeEnabled());
    await user.click(learn);
    await waitFor(() => expect(learn).toBeDisabled());
    expect(learn).toHaveTextContent("正在分析差异…");
    resolveSuggestions?.([]);
    await waitFor(() => expect(bodyText()).toMatch(/没有.*差异|无差异/));
    expect(bodyText()).toContain("个人词典");
  });

  it("AC-13 有候选时打开审阅对话框，确认后合并保存设置并提示新增数量", async () => {
    const entry = makeHistoryEntry();
    api.listVoiceHistory.mockResolvedValue([entry]);
    api.correctVoiceHistory.mockResolvedValue({
      ...entry,
      final_text: "打开Tauri。",
      corrected_at: 1766000001000,
    });
    api.getVoiceCorrectionSuggestions.mockResolvedValue([
      { from: "淘里", to: "Tauri", word_boundary: false, vocabulary: "Tauri" },
    ]);
    const user = userEvent.setup();
    renderVoicePage();
    await openHistory(user);
    await selectEntry(user, "Code.exe");
    const finalText = screen.getByLabelText("最终文本");
    await user.clear(finalText);
    await user.type(finalText, "打开Tauri。");
    await user.click(screen.getByRole("button", { name: "保存修正" }));
    await screen.findAllByText("已修正");
    expect(api.saveVoiceSettings).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "记住这次修正" }));
    const dialog = within(await screen.findByRole("dialog", { name: "记住这次修正" }));
    expect(api.getVoiceCorrectionSuggestions).toHaveBeenCalledWith("h1");
    expect(api.saveVoiceSettings).not.toHaveBeenCalled();
    expect(dialog.getByText("淘里")).toBeVisible();
    expect(dialog.getByText("Tauri")).toBeVisible();
    expect(dialog.getByRole("radio", { name: "全部应用" })).toBeVisible();
    await user.click(dialog.getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "记住这次修正" })).not.toBeInTheDocument());
    expect(api.saveVoiceSettings).not.toHaveBeenCalled();
    expect(notifications.success).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "记住这次修正" }));
    const again = within(await screen.findByRole("dialog", { name: "记住这次修正" }));
    const rule = again.getByRole("checkbox", { name: "选择规则 淘里 改为 Tauri" });
    expect(rule).toHaveAttribute("aria-checked", "true");
    const vocab = again.getByRole("checkbox", { name: "同时把「Tauri」加入个人词典" });
    expect(vocab).toHaveAttribute("aria-checked", "false");
    await user.click(again.getByRole("radio", { name: "全部应用" }));
    await user.click(vocab);
    expect(vocab).toHaveAttribute("aria-checked", "true");
    await user.click(again.getByRole("button", { name: "确认保存规则" }));
    await waitFor(() => expect(api.saveVoiceSettings).toHaveBeenCalled());
    expect(savedSettings(api.saveVoiceSettings)).toEqual(
      expect.objectContaining({
        provider: "deepseek",
        replacements: [{ from: "淘里", to: "Tauri", executable: null, word_boundary: false }],
        vocabulary: ["Tauri"],
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "记住这次修正" })).not.toBeInTheDocument());
    await waitFor(() =>
      expect(
        (/1.*替换规则/.test(bodyText()) && /1.*词典术语/.test(bodyText())) ||
          feedbackShown(notifications, "success", /1/),
      ).toBe(true),
    );
    await user.click(screen.getByRole("tab", { name: "词典与规则" }));
    expect(await screen.findByText("淘里 → Tauri")).toBeVisible();
    expect(screen.getAllByText("Tauri").length).toBeGreaterThan(0);
  });

  it("AC-13 默认以当前应用为作用范围，确认后写入 executable 且不改词典", async () => {
    const entry = makeHistoryEntry({ id: "h2" });
    api.listVoiceHistory.mockResolvedValue([entry]);
    api.correctVoiceHistory.mockResolvedValue({
      ...entry,
      final_text: "打开Tauri。",
      corrected_at: 1766000001000,
    });
    api.getVoiceCorrectionSuggestions.mockResolvedValue([
      { from: "淘里", to: "Tauri", word_boundary: false, vocabulary: "Tauri" },
    ]);
    const user = userEvent.setup();
    renderVoicePage();
    await openHistory(user);
    await selectEntry(user, "Code.exe");
    const finalText = screen.getByLabelText("最终文本");
    await user.clear(finalText);
    await user.type(finalText, "打开Tauri。");
    await user.click(screen.getByRole("button", { name: "保存修正" }));
    await screen.findAllByText("已修正");
    await user.click(screen.getByRole("button", { name: "记住这次修正" }));
    const dialog = within(await screen.findByRole("dialog", { name: "记住这次修正" }));
    expect(dialog.getByRole("radio", { name: "当前应用（Code.exe）" })).toHaveAttribute("aria-checked", "true");
    await user.click(dialog.getByRole("button", { name: "确认保存规则" }));
    await waitFor(() => expect(api.saveVoiceSettings).toHaveBeenCalled());
    expect(savedSettings(api.saveVoiceSettings)).toEqual(
      expect.objectContaining({
        replacements: [{ from: "淘里", to: "Tauri", executable: "Code.exe", word_boundary: false }],
        vocabulary: [],
      }),
    );
  });

  it("AC-13 已有规则时审阅框禁用重复项，不覆盖原规则，确认按钮不可用", async () => {
    api.loadVoiceSettings.mockResolvedValue(
      settingsWith({
        replacements: [{ from: "淘里", to: "Tauri", executable: null, word_boundary: false }],
      }),
    );
    const entry = makeHistoryEntry();
    api.listVoiceHistory.mockResolvedValue([entry]);
    api.correctVoiceHistory.mockResolvedValue({
      ...entry,
      final_text: "打开Tauri。",
      corrected_at: 1766000001000,
    });
    api.getVoiceCorrectionSuggestions.mockResolvedValue([
      { from: "淘里", to: "Tauri", word_boundary: false, vocabulary: null },
    ]);
    const user = userEvent.setup();
    renderVoicePage();
    await openHistory(user);
    await selectEntry(user, "Code.exe");
    const finalText = screen.getByLabelText("最终文本");
    await user.clear(finalText);
    await user.type(finalText, "打开Tauri。");
    await user.click(screen.getByRole("button", { name: "保存修正" }));
    await screen.findAllByText("已修正");
    await user.click(screen.getByRole("button", { name: "记住这次修正" }));
    const dialog = within(await screen.findByRole("dialog", { name: "记住这次修正" }));
    const rule = dialog.getByRole("checkbox", { name: "选择规则 淘里 改为 Tauri" });
    expect(rule).toBeDisabled();
    expect(rule).toHaveAttribute("aria-checked", "false");
    expect(dialog.getByText(/全部应用已有规则/)).toBeVisible();
    expect(dialog.getByRole("button", { name: "确认保存规则" })).toBeDisabled();
    await user.click(dialog.getByRole("button", { name: "取消" }));
    expect(api.saveVoiceSettings).not.toHaveBeenCalled();
  });
});

describe("听写历史删除与清空", () => {
  it("AC-11/AC-13 删除与清空都要先确认，取消不调用，确认后更新列表与选中", async () => {
    const first = makeHistoryEntry({
      id: "h1",
      executable: "One.exe",
      raw_text: "第一条内容。",
      polished_text: "第一条内容。",
      delivered_text: "第一条内容。",
      final_text: "第一条内容。",
    });
    const second = makeHistoryEntry({
      id: "h2",
      executable: "Two.exe",
      raw_text: "第二条内容。",
      polished_text: "第二条内容。",
      delivered_text: "第二条内容。",
      final_text: "第二条内容。",
    });
    api.listVoiceHistory.mockResolvedValue([first, second]);
    const user = userEvent.setup();
    renderVoicePage();
    await openHistory(user);
    expect(await screen.findByText("第一条内容。")).toBeVisible();
    expect(bodyText()).toContain("2 / 200 条");
    await selectEntry(user, "One.exe");
    await user.click(screen.getAllByRole("button", { name: /删除/ })[0]);
    let dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(api.deleteVoiceHistory).not.toHaveBeenCalled();
    await user.click(screen.getAllByRole("button", { name: /删除/ })[0]);
    dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: /^删除/ }));
    await waitFor(() => expect(api.deleteVoiceHistory).toHaveBeenCalledWith("h1"));
    await waitFor(() => expect(screen.queryByText("第一条内容。")).not.toBeInTheDocument());
    expect(bodyText()).toContain("1 / 200 条");
    expect(await screen.findByText("从左侧选择一条记录查看和修正")).toBeVisible();
    await waitFor(() =>
      expect(feedbackShown(notifications, "success", /删除/) || /已删除/.test(bodyText())).toBe(true),
    );
    expect(api.saveVoiceSettings).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "清空历史" }));
    dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(api.clearVoiceHistory).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "清空历史" }));
    dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: /^清空/ }));
    await waitFor(() => expect(api.clearVoiceHistory).toHaveBeenCalledOnce());
    expect(await screen.findByText(/还没有.*记录|暂无.*记录|没有.*记录/)).toBeVisible();
    expect(screen.getByText("0 / 200 条")).toBeVisible();
  });

  it("AC-13 删除与清空失败给出错误反馈并保留记录", async () => {
    const first = makeHistoryEntry({
      id: "h1",
      executable: "One.exe",
      raw_text: "保留内容。",
      polished_text: "保留内容。",
      delivered_text: "保留内容。",
      final_text: "保留内容。",
    });
    api.listVoiceHistory.mockResolvedValue([first]);
    api.deleteVoiceHistory.mockRejectedValueOnce(new Error("删除记录失败"));
    api.clearVoiceHistory.mockRejectedValueOnce(new Error("清空记录失败"));
    const user = userEvent.setup();
    renderVoicePage();
    await openHistory(user);
    expect(await screen.findByText("保留内容。")).toBeVisible();
    await user.click(screen.getAllByRole("button", { name: /删除/ })[0]);
    let dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: /^删除/ }));
    await waitFor(() =>
      expect(bodyText().includes("删除记录失败") || feedbackShown(notifications, "error", /删除记录失败/)).toBe(true),
    );
    expect(screen.getByText("保留内容。")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "清空历史" }));
    dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: /^清空/ }));
    await waitFor(() =>
      expect(bodyText().includes("清空记录失败") || feedbackShown(notifications, "error", /清空记录失败/)).toBe(true),
    );
    expect(screen.getByText("保留内容。")).toBeVisible();
    expect(bodyText()).toContain("1 / 200 条");
  });
});

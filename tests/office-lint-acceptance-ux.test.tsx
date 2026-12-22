import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RULE_PRESETS_STORAGE_KEY, loadCustomPresets, saveCustomPreset } from "@/lib/office-lint/presets";
import { rulesForFormat } from "@/lib/office-lint/engine";
import type { LintReport } from "@/lib/office-lint/types";
import { STATE_COPY } from "@/lib/state-copy";
import DocLintPage from "@/pages/DocLintPage";
import {
  XLSX_MIME,
  docxFile,
  fontFamilyDocxBody,
  pdfFile,
  styledDocxBody,
  xlsxBytes,
  xlsxFile,
} from "./ux-acceptance-helpers";

const modals = vi.hoisted(() => ({ confirm: vi.fn() }));
vi.mock("@/components/layout/ConfirmProvider", () => ({ useModals: () => ({ showConfirm: modals.confirm }) }));

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  loading: vi.fn(),
  dismiss: vi.fn(),
}));
vi.mock("@/lib/toast", () => ({ toast: toastMock }));

const downloads = vi.hoisted(() => ({ downloadBytes: vi.fn() }));
vi.mock("@/lib/browser-download", () => ({
  downloadBytes: (...args: unknown[]) => downloads.downloadBytes(...args),
  downloadBlob: vi.fn(),
}));

function toastText(): string {
  const calls = [...toastMock.success.mock.calls, ...toastMock.error.mock.calls, ...toastMock.info.mock.calls];
  return calls
    .map((args) => args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "))
    .join(" | ");
}

async function loadFile(container: HTMLElement, file: File): Promise<void> {
  const input = container.querySelector('input[type="file"]');
  if (!input) throw new Error("未找到文件输入控件");
  fireEvent.change(input, { target: { files: [file] } });
  await waitFor(() => expect(screen.getByText(/条规则 · 用时/)).toBeInTheDocument(), { timeout: 20000 });
}

function openPresetsTab(): void {
  const tab = screen.getByRole("tab", { name: "预设" });
  fireEvent.mouseDown(tab);
  fireEvent.click(tab);
}

function issueSearchInput(): HTMLInputElement {
  const input = screen.queryByLabelText("搜索问题") ?? screen.queryByPlaceholderText(/搜索问题/);
  if (!input) throw new Error("问题区缺少搜索框（约定 aria-label 或 placeholder 为「搜索问题」）");
  return input as HTMLInputElement;
}

function presetImportInput(): HTMLInputElement {
  const input = screen.queryByLabelText("导入预设", { selector: "input" }) ?? screen.queryByLabelText("导入预设");
  if (!input) throw new Error("预设页缺少导入文件控件（约定 FileDropzone label 为「导入预设」）");
  return input as HTMLInputElement;
}

function totalIssues(): number {
  const text = screen.getByText(/显示 \d+\/\d+ 个问题/).textContent ?? "";
  const match = text.match(/\/(\d+)/);
  if (!match) throw new Error("无法读取问题总数：" + text);
  return Number(match[1]);
}

function visibleIssues(): number {
  const text = screen.getByText(/显示 \d+\/\d+ 个问题/).textContent ?? "";
  const match = text.match(/(\d+)\//);
  if (!match) throw new Error("无法读取当前显示的问题数：" + text);
  return Number(match[1]);
}

function summaryTile(label: string): HTMLElement {
  const compact = label.replace(/\s+/g, "");
  const button = screen.getAllByRole("button").find((candidate) => {
    const text = (candidate.textContent ?? "").replace(/\s+/g, "");
    return new RegExp("^" + compact + "\\d+$").test(text);
  });
  if (!button) throw new Error("未找到统计按钮：" + label);
  return button;
}

function summaryTileCount(label: string): number {
  const text = (summaryTile(label).textContent ?? "").replace(/\s+/g, "");
  const match = text.match(/(\d+)$/);
  if (!match) throw new Error("统计按钮缺少数字：" + label);
  return Number(match[1]);
}

function chartElements(): Element[] {
  return Array.from(document.querySelectorAll('[aria-roledescription="chart"], .fluent-chart'));
}

function pressShortcut(target: Element, init: KeyboardEventInit): boolean {
  return fireEvent.keyDown(target, init);
}

interface WorkerRequestLike {
  kind?: string;
  fileName?: string;
  enabledRuleIds?: string[];
}

class PageWorker {
  static instances: PageWorker[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() {
    PageWorker.instances.push(this);
  }
  emit(data: unknown): void {
    this.onmessage?.({ data } as MessageEvent);
  }
  request(index = 0): WorkerRequestLike {
    return (this.postMessage.mock.calls[index]?.[0] ?? {}) as WorkerRequestLike;
  }
}

function fakeReport(fileName: string, message: string): LintReport {
  return {
    format: "xlsx",
    fileName,
    issues: [{ ruleId: "xlsx-gridlines", severity: "warning", message, location: { sheet: "Sheet1", cell: "A1" } }],
    ruleCount: 1,
    fixableCount: 0,
    counts: { error: 0, warning: 1, info: 0 },
    durationMs: 5,
  };
}

function deferredFile(name: string): { file: File; resolve: () => void } {
  const file = new File(["placeholder"], name, { type: XLSX_MIME });
  let resolveRead: (value: ArrayBuffer) => void = () => {};
  const pending = new Promise<ArrayBuffer>((resolve) => {
    resolveRead = resolve;
  });
  Object.defineProperty(file, "arrayBuffer", { configurable: true, value: () => pending });
  return { file, resolve: () => resolveRead(new Uint8Array([1, 2, 3, 4]).buffer) };
}

function comparisonLine(prefix: "修复前" | "修复后"): string {
  const matches = screen.getAllByText((_content, element) => {
    if (element?.tagName !== "P") return false;
    return (element.textContent ?? "").trim().startsWith(prefix + "：");
  });
  if (matches.length !== 1) throw new Error("未找到唯一的" + prefix + "对比行");
  return (matches[0].textContent ?? "").replace(/\s+/g, "");
}

beforeEach(() => {
  PageWorker.instances = [];
  localStorage.clear();
  modals.confirm.mockReset();
  toastMock.success.mockReset();
  toastMock.error.mockReset();
  toastMock.info.mockReset();
  toastMock.loading.mockReset();
  toastMock.dismiss.mockReset();
  downloads.downloadBytes.mockReset();
  downloads.downloadBytes.mockResolvedValue(true);
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText, readText: vi.fn().mockResolvedValue("") },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  PageWorker.instances = [];
});

describe("AC-16 预设导入导出页面", () => {
  it("AC-16 无自定义预设时导出按钮禁用，保存后可导出仅含自定义预设的 JSON", async () => {
    render(<DocLintPage />);
    openPresetsTab();
    const exportButton = screen.getByRole("button", { name: "导出预设" });
    expect(exportButton).toBeDisabled();

    fireEvent.change(screen.getByLabelText("预设名称"), { target: { value: "对外交付精简" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(screen.getByText("对外交付精简")).toBeInTheDocument();
    expect(exportButton).not.toBeDisabled();

    fireEvent.click(exportButton);
    await waitFor(() => expect(downloads.downloadBytes).toHaveBeenCalledTimes(1));

    const [bytes, mime, filename] = downloads.downloadBytes.mock.calls[0] as [Uint8Array, string, string];
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as {
      version: number;
      presets: Array<{ name: string; description: string; enabledRuleIds: string[] }>;
    };
    expect(parsed.version).toBe(1);
    expect(parsed.presets).toHaveLength(1);
    expect(parsed.presets[0].name).toBe("对外交付精简");
    expect(parsed.presets[0].enabledRuleIds.length).toBeGreaterThan(0);
    expect(mime).toMatch(/json/i);
    expect(filename).toMatch(/\.json$/);
  });

  it("AC-16 通过 FileDropzone 导入预设，提示导入与跳过数量并刷新列表持久化", async () => {
    render(<DocLintPage />);
    openPresetsTab();
    const input = presetImportInput();
    const file = new File(
      [
        JSON.stringify({
          version: 1,
          presets: [
            { name: "导入组合", description: "", enabledRuleIds: ["xlsx-gridlines", "unknown-rule"] },
            { name: "默认", description: "", enabledRuleIds: [] },
            { name: "导入组合", description: "重复项", enabledRuleIds: [] },
          ],
        }),
      ],
      "presets.json",
      { type: "application/json" },
    );
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => expect(toastText()).toMatch(/导入[\s\S]*1/));
    expect(toastText()).toMatch(/跳过[\s\S]*2/);
    expect(await screen.findByText("导入组合")).toBeInTheDocument();

    const stored = JSON.parse(localStorage.getItem(RULE_PRESETS_STORAGE_KEY) ?? "[]") as Array<{
      name: string;
      enabledRuleIds: string[];
    }>;
    const imported = stored.find((preset) => preset.name === "导入组合");
    expect(imported).toBeDefined();
    expect(imported!.enabledRuleIds).toEqual(["xlsx-gridlines"]);
    expect(loadCustomPresets().map((preset) => preset.name)).toEqual(["导入组合"]);
  });

  it("AC-16 导入非法 JSON 时报错且不修改已有预设", async () => {
    saveCustomPreset("保留组合", ["xlsx-gridlines"]);
    const snapshot = localStorage.getItem(RULE_PRESETS_STORAGE_KEY);
    render(<DocLintPage />);
    openPresetsTab();
    const file = new File(["{not json"], "broken.json", { type: "application/json" });
    fireEvent.change(presetImportInput(), { target: { files: [file] } });

    await waitFor(() => expect(toastMock.error).toHaveBeenCalled());
    expect(toastMock.success).not.toHaveBeenCalled();
    expect(localStorage.getItem(RULE_PRESETS_STORAGE_KEY)).toBe(snapshot);
    expect(loadCustomPresets().map((preset) => preset.name)).toEqual(["保留组合"]);
  });

  it("AC-16 skipped 为 0 时提示仍包含导入与跳过数量", async () => {
    render(<DocLintPage />);
    openPresetsTab();
    const file = new File(
      [
        JSON.stringify({
          version: 1,
          presets: [{ name: "无跳过组合", description: "", enabledRuleIds: ["xlsx-gridlines"] }],
        }),
      ],
      "presets.json",
      { type: "application/json" },
    );
    fireEvent.change(presetImportInput(), { target: { files: [file] } });

    await waitFor(() => expect(toastMock.success).toHaveBeenCalled());
    const successText = toastMock.success.mock.calls
      .map((args) => args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "))
      .join(" | ");
    expect(successText).toMatch(/导入\s*1\s*个/);
    expect(successText).toMatch(/跳过\s*0\s*个/);
  });
});

describe("AC-17 问题搜索与复制位置", () => {
  it("AC-17 问题搜索按 message、位置、规则 label 与规则 id 忽略大小写过滤，且不影响规则目录搜索", async () => {
    const { container } = render(<DocLintPage />);
    await loadFile(container, await xlsxFile());
    const search = issueSearchInput();

    fireEvent.change(search, { target: { value: "活动单元格是 B2" } });
    expect(visibleIssues()).toBe(1);
    expect(screen.getByText("活动单元格是 B2，不是 A1。")).toBeInTheDocument();

    fireEvent.change(search, { target: { value: "XLSX-ACTIVE-SHEET-A1" } });
    expect(visibleIssues()).toBe(2);

    fireEvent.change(search, { target: { value: "活动页与 a1 光标" } });
    expect(visibleIssues()).toBe(2);

    fireEvent.change(search, { target: { value: "sheet1 · b2" } });
    expect(visibleIssues()).toBe(1);
    expect(screen.getByText("活动单元格是 B2，不是 A1。")).toBeInTheDocument();

    const ruleSearch = screen.getByLabelText("筛选规则");
    fireEvent.change(ruleSearch, { target: { value: "字体" } });
    expect(ruleSearch).toHaveValue("字体");
    expect(search).toHaveValue("sheet1 · b2");
    expect(visibleIssues()).toBe(1);
    expect(screen.queryByText("隐藏网格线")).not.toBeInTheDocument();
    expect(screen.getAllByText("字体规范").length).toBeGreaterThan(0);

    fireEvent.change(search, { target: { value: "" } });
    expect(visibleIssues()).toBe(totalIssues());
    expect(ruleSearch).toHaveValue("字体");
  });

  it("AC-17 问题搜索与严重度筛选为 AND 关系，无结果时显示空状态并可清除条件", async () => {
    const { container } = render(<DocLintPage />);
    await loadFile(container, await xlsxFile());
    const search = issueSearchInput();
    fireEvent.change(search, { target: { value: "活动单元格" } });
    expect(visibleIssues()).toBe(1);

    fireEvent.click(summaryTile("提示"));
    expect(visibleIssues()).toBe(0);
    expect(screen.getByText(STATE_COPY["no-results"].title)).toBeInTheDocument();
    const clearButton = screen.getAllByRole("button").find((button) => /清除/.test(button.textContent ?? ""));
    expect(clearButton).toBeDefined();
    fireEvent.click(clearButton!);

    expect(search).toHaveValue("");
    expect(visibleIssues()).toBe(totalIssues());
    expect(screen.queryByRole("button", { name: "清除筛选" })).not.toBeInTheDocument();
  });

  it("AC-17 问题搜索与可修复筛选为 AND 关系", async () => {
    const { container } = render(<DocLintPage />);
    await loadFile(container, await xlsxFile());
    const search = issueSearchInput();
    fireEvent.change(search, { target: { value: "工作表仍使用默认名称" } });
    expect(visibleIssues()).toBe(1);

    fireEvent.click(summaryTile("可修复"));
    expect(visibleIssues()).toBe(0);
    expect(screen.getByText(STATE_COPY["no-results"].title)).toBeInTheDocument();
  });

  it("AC-17 复制位置复制 Sheet1 · B2 并提示", async () => {
    const { container } = render(<DocLintPage />);
    await loadFile(container, await xlsxFile());
    fireEvent.change(issueSearchInput(), { target: { value: "活动单元格是 B2" } });
    fireEvent.click(screen.getByRole("button", { name: /复制位置/ }));

    const writeText = vi.mocked(navigator.clipboard.writeText);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Sheet1 · B2"));
    expect(toastText()).toMatch(/复制/);
  });

  it("AC-17 复制位置支持 PDF 的 page:N 与 Word 的 word/document.xml 文本", async () => {
    const first = render(<DocLintPage />);
    await loadFile(first.container, await pdfFile("sample.pdf", 3));
    fireEvent.change(issueSearchInput(), { target: { value: "第 3 页的" } });
    fireEvent.click(screen.getByRole("button", { name: /复制位置/ }));
    const writeText = vi.mocked(navigator.clipboard.writeText);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("page:3"));
    cleanup();

    toastMock.success.mockReset();
    toastMock.info.mockReset();
    const second = render(<DocLintPage />);
    await loadFile(second.container, await docxFile(fontFamilyDocxBody(), "font.docx"));
    fireEvent.change(issueSearchInput(), { target: { value: "字体不符合材料规范" } });
    fireEvent.click(screen.getByRole("button", { name: /复制位置/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("word/document.xml"));
  });

  it("AC-17 无位置的问题不提供复制位置动作", async () => {
    const { container } = render(<DocLintPage />);
    await loadFile(container, await xlsxFile({ workbookView: 'activeTab="1"' }));
    fireEvent.change(issueSearchInput(), { target: { value: "打开文件时停留在第 2 个工作表" } });
    expect(screen.getByText(/打开文件时停留在第 2 个工作表/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /复制位置/ })).not.toBeInTheDocument();
  });
});

describe("AC-18 快捷键", () => {
  it("AC-18 Ctrl+Enter 重新检查并 preventDefault", async () => {
    const { container } = render(<DocLintPage />);
    await loadFile(container, await xlsxFile());
    const initialRuleCount = Number(
      (screen.getByText(/\d+ 条规则 · 用时/).textContent ?? "").match(/(\d+) 条规则/)?.[1],
    );
    expect(initialRuleCount).toBeGreaterThan(0);

    fireEvent.click(screen.getByLabelText("活动页与 A1 光标"));
    expect(screen.getByText(/规则已更改/)).toBeInTheDocument();

    const heading = screen.getByRole("heading", { name: "文档体检" });
    const notPrevented = pressShortcut(heading, { key: "Enter", code: "Enter", ctrlKey: true });
    expect(notPrevented).toBe(false);

    await waitFor(
      () => expect(screen.getByText(new RegExp(initialRuleCount - 1 + " 条规则 · 用时"))).toBeInTheDocument(),
      { timeout: 20000 },
    );
    expect(screen.queryByText(/规则已更改/)).not.toBeInTheDocument();
  });

  it("AC-18 Ctrl+Shift+F 打开自动修复确认并 preventDefault", async () => {
    const { container } = render(<DocLintPage />);
    await loadFile(container, await xlsxFile());
    const heading = screen.getByRole("heading", { name: "文档体检" });
    const notPrevented = pressShortcut(heading, { key: "F", code: "KeyF", ctrlKey: true, shiftKey: true });
    expect(notPrevented).toBe(false);
    expect(await screen.findByText("确认自动修复", undefined, { timeout: 20000 })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByText("确认自动修复")).not.toBeInTheDocument());
  });

  it("AC-18 不可修复时 Ctrl+Shift+F 不动作", async () => {
    const disabled = rulesForFormat("xlsx")
      .filter((rule) => rule.fixable)
      .map((rule) => rule.id);
    localStorage.setItem("doc-lint-disabled-rules", JSON.stringify(disabled));
    const { container } = render(<DocLintPage />);
    await loadFile(container, await xlsxFile());
    expect(summaryTileCount("可修复")).toBe(0);

    const heading = screen.getByRole("heading", { name: "文档体检" });
    pressShortcut(heading, { key: "F", code: "KeyF", ctrlKey: true, shiftKey: true });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(screen.queryByText("确认自动修复")).not.toBeInTheDocument();
  });

  it("AC-18 Ctrl+O 无文件时打开文件选择，已有文件时走更换确认并 preventDefault", async () => {
    const clickSpy = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    render(<DocLintPage />);
    const heading = screen.getByRole("heading", { name: "文档体检" });
    expect(pressShortcut(heading, { key: "o", code: "KeyO", ctrlKey: true })).toBe(false);
    expect(clickSpy).toHaveBeenCalled();
    cleanup();

    modals.confirm.mockResolvedValueOnce(false);
    const second = render(<DocLintPage />);
    await loadFile(second.container, await xlsxFile());
    const replaceHeading = screen.getByRole("heading", { name: "文档体检" });
    expect(pressShortcut(replaceHeading, { key: "o", code: "KeyO", ctrlKey: true })).toBe(false);
    await waitFor(() => expect(modals.confirm).toHaveBeenCalledTimes(1));
    expect(modals.confirm).toHaveBeenCalledWith(
      "更换文件",
      expect.stringContaining("检测报告"),
      expect.objectContaining({ confirmText: "更换文件" }),
    );
  });

  it("AC-18 Ctrl+O 确认后取消文件选择器，再拖入更换文件必须再次确认", async () => {
    vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    const { container } = render(<DocLintPage />);
    await loadFile(container, await xlsxFile());
    modals.confirm.mockReset();
    modals.confirm.mockResolvedValueOnce(true);
    const heading = screen.getByRole("heading", { name: "文档体检" });
    expect(pressShortcut(heading, { key: "o", code: "KeyO", ctrlKey: true })).toBe(false);
    await waitFor(() => expect(modals.confirm).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(HTMLInputElement.prototype.click).toHaveBeenCalled());

    modals.confirm.mockResolvedValueOnce(false);
    const replacement = new File([Uint8Array.from(await xlsxBytes())], "replacement.xlsx", { type: XLSX_MIME });
    fireEvent.drop(screen.getByRole("button", { name: "更换文件" }), {
      dataTransfer: { files: [replacement] },
    });

    await waitFor(() => expect(modals.confirm).toHaveBeenCalledTimes(2), { timeout: 2000 });
    expect(modals.confirm).toHaveBeenLastCalledWith(
      "更换文件",
      expect.stringContaining("检测报告"),
      expect.objectContaining({ confirmText: "更换文件" }),
    );
    expect(screen.getByText("sample.xlsx")).toBeInTheDocument();
    expect(screen.queryByText("replacement.xlsx")).not.toBeInTheDocument();
  });

  it("AC-18 Ctrl+O 确认后取消文件选择器，再粘贴更换文件必须再次确认", async () => {
    vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    const { container } = render(<DocLintPage />);
    await loadFile(container, await xlsxFile());
    modals.confirm.mockReset();
    modals.confirm.mockResolvedValueOnce(true);
    const heading = screen.getByRole("heading", { name: "文档体检" });
    expect(pressShortcut(heading, { key: "o", code: "KeyO", ctrlKey: true })).toBe(false);
    await waitFor(() => expect(modals.confirm).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(HTMLInputElement.prototype.click).toHaveBeenCalled());

    modals.confirm.mockResolvedValueOnce(false);
    const replacement = new File([Uint8Array.from(await xlsxBytes())], "pasted.xlsx", { type: XLSX_MIME });
    const dropzone = screen.getByRole("button", { name: "更换文件" }).closest('[data-slot="file-input-dropzone"]');
    if (!dropzone) throw new Error("未找到更换文件拖放区");
    fireEvent.paste(dropzone, {
      clipboardData: { files: [replacement], items: [], getData: () => "" },
    });

    await waitFor(() => expect(modals.confirm).toHaveBeenCalledTimes(2), { timeout: 2000 });
    expect(screen.queryByText("pasted.xlsx")).not.toBeInTheDocument();
    expect(screen.getByText("sample.xlsx")).toBeInTheDocument();
  });

  it("AC-18 输入框内不触发快捷键", async () => {
    const { container } = render(<DocLintPage />);
    await loadFile(container, await xlsxFile());
    const initialRuleCount = Number(
      (screen.getByText(/\d+ 条规则 · 用时/).textContent ?? "").match(/(\d+) 条规则/)?.[1],
    );
    fireEvent.click(screen.getByLabelText("活动页与 A1 光标"));
    expect(screen.getByText(/规则已更改/)).toBeInTheDocument();

    const ruleSearch = screen.getByLabelText("筛选规则");
    ruleSearch.focus();
    expect(document.activeElement).toBe(ruleSearch);
    pressShortcut(ruleSearch, { key: "Enter", code: "Enter", ctrlKey: true });
    pressShortcut(ruleSearch, { key: "F", code: "KeyF", ctrlKey: true, shiftKey: true });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(screen.getByText(/规则已更改/)).toBeInTheDocument();
    expect(screen.queryByText("确认自动修复")).not.toBeInTheDocument();

    ruleSearch.blur();
    const heading = screen.getByRole("heading", { name: "文档体检" });
    pressShortcut(heading, { key: "Enter", code: "Enter", ctrlKey: true });
    await waitFor(
      () => expect(screen.getByText(new RegExp(initialRuleCount - 1 + " 条规则 · 用时"))).toBeInTheDocument(),
      { timeout: 20000 },
    );
  });

  it("AC-18 忙碌时快捷键不动作，空闲后恢复", async () => {
    const { container } = render(<DocLintPage />);
    await loadFile(container, await xlsxFile());
    const heading = screen.getByRole("heading", { name: "文档体检" });

    fireEvent.click(screen.getByRole("button", { name: /重新检查/ }));
    expect(screen.getByRole("button", { name: "取消" })).toBeInTheDocument();
    modals.confirm.mockClear();
    pressShortcut(heading, { key: "o", code: "KeyO", ctrlKey: true });
    pressShortcut(heading, { key: "F", code: "KeyF", ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(screen.queryByRole("button", { name: "取消" })).not.toBeInTheDocument(), {
      timeout: 20000,
    });
    expect(modals.confirm).not.toHaveBeenCalled();
    expect(screen.queryByText("确认自动修复")).not.toBeInTheDocument();

    pressShortcut(heading, { key: "F", code: "KeyF", ctrlKey: true, shiftKey: true });
    expect(await screen.findByText("确认自动修复", undefined, { timeout: 20000 })).toBeInTheDocument();
  });

  it("AC-18 对话框打开时不触发，也不拦截其他快捷键", async () => {
    const { container } = render(<DocLintPage />);
    await loadFile(container, await xlsxFile());
    fireEvent.click(screen.getByRole("button", { name: /自动修复/ }));
    expect(await screen.findByText("确认自动修复", undefined, { timeout: 20000 })).toBeInTheDocument();

    modals.confirm.mockClear();
    const heading = screen.getByRole("heading", { name: "文档体检" });
    pressShortcut(heading, { key: "o", code: "KeyO", ctrlKey: true });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(modals.confirm).not.toHaveBeenCalled();
    expect(pressShortcut(heading, { key: "s", code: "KeyS", ctrlKey: true })).toBe(true);
  });

  it("AC-18 无文件时重检与修复快捷键不动作", () => {
    render(<DocLintPage />);
    const heading = screen.getByRole("heading", { name: "文档体检" });
    pressShortcut(heading, { key: "Enter", code: "Enter", ctrlKey: true });
    pressShortcut(heading, { key: "F", code: "KeyF", ctrlKey: true, shiftKey: true });
    expect(screen.getByText("拖入文档开始体检")).toBeInTheDocument();
    expect(screen.queryByText("确认自动修复")).not.toBeInTheDocument();
  });
});

describe("AC-19 页面取消回归", () => {
  it("AC-19 取消检查保留上一次报告并提示已取消", async () => {
    const { container } = render(<DocLintPage />);
    await loadFile(container, await xlsxFile());
    const before = totalIssues();

    fireEvent.click(screen.getByRole("button", { name: /重新检查/ }));
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await waitFor(() => expect(toastMock.info).toHaveBeenCalledWith("已取消检查"), { timeout: 20000 });
    expect(totalIssues()).toBe(before);
    expect(screen.queryByText(/条规则 · 用时/)).toBeInTheDocument();
  });
});

describe("AC-19 页面 Worker 生命周期", () => {
  it("AC-19 页面卸载时终止进行中的 Worker", async () => {
    vi.stubGlobal("Worker", PageWorker);
    const view = render(<DocLintPage />);
    const input = view.container.querySelector('input[type="file"]');
    fireEvent.change(input!, { target: { files: [await xlsxFile()] } });

    await waitFor(() => expect(PageWorker.instances).toHaveLength(1));
    const worker = PageWorker.instances[0];
    expect(worker.request().fileName).toBe("sample.xlsx");

    view.unmount();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it("AC-19 文件读取期间卸载不再启动 Worker 或更新状态", async () => {
    vi.stubGlobal("Worker", PageWorker);
    const view = render(<DocLintPage />);
    const input = view.container.querySelector('input[type="file"]');
    const pending = deferredFile("late.xlsx");
    fireEvent.change(input!, { target: { files: [pending.file] } });
    expect(PageWorker.instances).toHaveLength(0);

    view.unmount();
    await act(async () => {
      pending.resolve();
      await new Promise((resolve) => setTimeout(resolve, 30));
    });

    expect(PageWorker.instances).toHaveLength(0);
    expect(toastMock.error).not.toHaveBeenCalled();
    expect(toastMock.success).not.toHaveBeenCalled();
  });

  it("AC-19 快速连续选择两个文件时后选文件生效，旧读取完成不覆盖新文件", async () => {
    vi.stubGlobal("Worker", PageWorker);
    const { container } = render(<DocLintPage />);
    const input = container.querySelector('input[type="file"]');
    const slow = deferredFile("slow.xlsx");
    const fast = deferredFile("fast.xlsx");
    fireEvent.change(input!, { target: { files: [slow.file] } });
    fireEvent.change(input!, { target: { files: [fast.file] } });

    fast.resolve();
    await waitFor(() => expect(PageWorker.instances).toHaveLength(1));
    const worker = PageWorker.instances[0];
    expect(worker.request().fileName).toBe("fast.xlsx");
    worker.emit({ kind: "result", result: fakeReport("fast.xlsx", "后选文件的问题") });
    await waitFor(() => expect(screen.getByText("后选文件的问题")).toBeInTheDocument());

    await act(async () => {
      slow.resolve();
      await new Promise((resolve) => setTimeout(resolve, 30));
    });

    expect(PageWorker.instances).toHaveLength(1);
    expect(screen.getByText("fast.xlsx")).toBeInTheDocument();
    expect(screen.getByText("后选文件的问题")).toBeInTheDocument();
    expect(screen.queryByText("slow.xlsx")).not.toBeInTheDocument();
  });

  it("AC-19 连续检查创建独立 Worker，旧 Worker 迟到结果不覆盖新结果", async () => {
    vi.stubGlobal("Worker", PageWorker);
    const { container } = render(<DocLintPage />);
    const input = container.querySelector('input[type="file"]');
    fireEvent.change(input!, { target: { files: [await xlsxFile()] } });
    await waitFor(() => expect(PageWorker.instances).toHaveLength(1));
    const first = PageWorker.instances[0];
    first.emit({ kind: "result", result: fakeReport("sample.xlsx", "第一次结果") });
    await waitFor(() => expect(screen.getByText("第一次结果")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /重新检查/ }));
    await waitFor(() => expect(PageWorker.instances).toHaveLength(2));
    const second = PageWorker.instances[1];
    expect(first.terminate).toHaveBeenCalledTimes(1);
    expect(second.request().fileName).toBe("sample.xlsx");

    first.emit({ kind: "result", result: fakeReport("sample.xlsx", "旧 Worker 迟到结果") });
    second.emit({ kind: "result", result: fakeReport("sample.xlsx", "第二次结果") });

    await waitFor(() => expect(screen.getByText("第二次结果")).toBeInTheDocument());
    expect(screen.queryByText("旧 Worker 迟到结果")).not.toBeInTheDocument();
    expect(screen.queryByText("第一次结果")).not.toBeInTheDocument();
  });

  it("AC-19 移除文件后旧检查结果到达不覆盖当前页面", async () => {
    vi.stubGlobal("Worker", PageWorker);
    const { container } = render(<DocLintPage />);
    const input = container.querySelector('input[type="file"]');
    fireEvent.change(input!, { target: { files: [await xlsxFile()] } });
    await waitFor(() => expect(PageWorker.instances).toHaveLength(1));
    const worker = PageWorker.instances[0];
    await waitFor(() => expect(screen.getByLabelText("移除文件")).toBeInTheDocument());

    fireEvent.click(screen.getByLabelText("移除文件"));
    await waitFor(() => expect(screen.getByText("拖入文档开始体检")).toBeInTheDocument());

    worker.emit({ kind: "result", result: fakeReport("sample.xlsx", "迟到的旧结果") });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });

    expect(screen.getByText("拖入文档开始体检")).toBeInTheDocument();
    expect(screen.queryByText("迟到的旧结果")).not.toBeInTheDocument();
    expect(screen.queryByText(/条规则 · 用时/)).not.toBeInTheDocument();
  });
});

describe("AC-20 可视化摘要页面", () => {
  it("AC-20 存在报告时展示概览，包含字号分布与颜色分布图表", async () => {
    const { container } = render(<DocLintPage />);
    await loadFile(container, await docxFile(styledDocxBody(), "styled.docx"));
    expect(screen.getByText(/概览/)).toBeInTheDocument();
    expect(screen.getByText(/字号分布/)).toBeInTheDocument();
    expect(screen.getByText(/颜色分布/)).toBeInTheDocument();
    expect(chartElements().length).toBeGreaterThan(0);
  });

  it("AC-20 空数据不绘空图，PDF 显示不提供字号/颜色统计", async () => {
    const plain = render(<DocLintPage />);
    await loadFile(plain.container, await docxFile("<w:p><w:r><w:t>Plain text 123</w:t></w:r></w:p>", "plain.docx"));
    expect(screen.getByText(/概览/)).toBeInTheDocument();
    expect(chartElements()).toHaveLength(0);
    cleanup();

    const pdf = render(<DocLintPage />);
    await loadFile(pdf.container, await pdfFile("sample.pdf", 3));
    expect(screen.getByText("该格式不提供字号/颜色统计")).toBeInTheDocument();
    expect(chartElements()).toHaveLength(0);
  });

  it("AC-20 修复副本重检后显示修复前后问题总数与各严重度对比，未修复时不显示", async () => {
    const { container } = render(<DocLintPage />);
    await loadFile(container, await xlsxFile());
    const beforeTotal = totalIssues();
    const beforeCounts = {
      error: summaryTileCount("错误"),
      warning: summaryTileCount("警告"),
      info: summaryTileCount("提示"),
    };
    expect(screen.queryAllByText(/修复前(?!请)/)).toHaveLength(0);
    expect(screen.queryAllByText(/修复后/)).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: /自动修复/ }));
    expect(await screen.findByText("确认自动修复", undefined, { timeout: 20000 })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "生成修复副本" }));

    await waitFor(() => expect(screen.queryAllByText(/修复前(?!请)/).length).toBeGreaterThan(0), {
      timeout: 20000,
    });
    expect(screen.queryAllByText(/修复后/).length).toBeGreaterThan(0);
    const afterTotal = totalIssues();
    const afterCounts = {
      error: summaryTileCount("错误"),
      warning: summaryTileCount("警告"),
      info: summaryTileCount("提示"),
    };
    expect(comparisonLine("修复前")).toBe(
      "修复前：共" +
        beforeTotal +
        "个问题，错误" +
        beforeCounts.error +
        "，警告" +
        beforeCounts.warning +
        "，提示" +
        beforeCounts.info,
    );
    expect(comparisonLine("修复后")).toBe(
      "修复后：共" +
        afterTotal +
        "个问题，错误" +
        afterCounts.error +
        "，警告" +
        afterCounts.warning +
        "，提示" +
        afterCounts.info,
    );
  });
});

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RULE_BY_ID } from "@/lib/office-lint/engine";
import type { FileFormat, FixResult, LintIssue, LintReport } from "@/lib/office-lint/types";
import { STATE_COPY } from "@/lib/state-copy";
import DocLintPage from "@/pages/DocLintPage";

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

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const PDF_MIME = "application/pdf";

class FakeWorker {
  static instances: FakeWorker[] = [];
  static pending: LintReport[] = [];
  static pendingFixes: FixResult[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  postMessage = vi.fn((request?: { kind?: string }) => {
    const result = request?.kind === "fix" ? FakeWorker.pendingFixes.shift() : FakeWorker.pending.shift();
    if (!result) return;
    setTimeout(() => {
      this.onmessage?.({ data: { kind: "result", result } } as MessageEvent);
    }, 0);
  });
  terminate = vi.fn();
  constructor() {
    FakeWorker.instances.push(this);
  }
}

function mimeFor(fileName: string): string {
  if (fileName.endsWith(".docx")) return DOCX_MIME;
  if (fileName.endsWith(".pptx")) return PPTX_MIME;
  if (fileName.endsWith(".pdf")) return PDF_MIME;
  return XLSX_MIME;
}

function makeReport(
  format: FileFormat,
  fileName: string,
  issues: LintIssue[],
  extra: Partial<LintReport> = {},
): LintReport {
  const counts = { error: 0, warning: 0, info: 0 };
  for (const issue of issues) counts[issue.severity] += 1;
  const fixableCount = issues.filter((issue) => RULE_BY_ID.get(issue.ruleId)?.fixable).length;
  return {
    format,
    fileName,
    issues,
    ruleCount: 1,
    fixableCount,
    counts,
    durationMs: 5,
    ...extra,
  };
}

function reportFile(report: LintReport): File {
  return new File([Uint8Array.from([1, 2, 3, 4])], report.fileName, { type: mimeFor(report.fileName) });
}

async function loadReport(container: HTMLElement, report: LintReport): Promise<void> {
  FakeWorker.pending.push(report);
  const input = container.querySelector('input[type="file"]');
  if (!input) throw new Error("未找到文件输入控件");
  fireEvent.change(input, { target: { files: [reportFile(report)] } });
  await waitFor(() => expect(screen.getByText(/条规则 · 用时/)).toBeInTheDocument(), { timeout: 5000 });
  if (report.issues[0]) {
    await waitFor(() => expect(screen.getByText(report.issues[0]!.message)).toBeInTheDocument(), {
      timeout: 5000,
    });
  }
}

async function confirmAutoFix(nextReport: LintReport): Promise<void> {
  FakeWorker.pendingFixes.push({
    bytes: Uint8Array.from([9, 9, 9, 9]),
    changes: [{ ruleId: "xlsx-gridlines", message: "已关闭网格线" }],
  });
  const fixButton = screen.getByRole("button", { name: /自动修复/ });
  await waitFor(() => expect(fixButton).not.toBeDisabled(), { timeout: 5000 });
  fireEvent.click(fixButton);
  await screen.findByText("确认自动修复", undefined, { timeout: 5000 });
  FakeWorker.pending.push(nextReport);
  fireEvent.click(screen.getByRole("button", { name: "生成修复副本" }));
}

async function replaceFile(report: LintReport): Promise<void> {
  FakeWorker.pending.push(report);
  modals.confirm.mockResolvedValueOnce(true);
  const input = screen.getByLabelText("更换文件", { selector: "input" });
  fireEvent.change(input, { target: { files: [reportFile(report)] } });
  await waitFor(() => expect(screen.getByText(report.issues[0]!.message)).toBeInTheDocument(), {
    timeout: 5000,
  });
  await waitFor(() => expect(screen.getByText(/条规则 · 用时/)).toBeInTheDocument(), { timeout: 5000 });
}

function installClipboardSpy(): void {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: vi.fn().mockResolvedValue(undefined), readText: vi.fn().mockResolvedValue("") },
  });
}

// userEvent.setup() 会用自带 Clipboard stub 覆盖 navigator.clipboard，setup 之后重新安装 spy 才能断言复制参数。
function setupUser(): ReturnType<typeof userEvent.setup> {
  const user = userEvent.setup();
  installClipboardSpy();
  return user;
}

function normalize(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function pageFilterTrigger(): HTMLElement {
  return screen.getByRole("combobox", { name: "按页/工作表筛选" });
}

function pageFilterLabel(): string {
  const trigger = pageFilterTrigger();
  if (trigger instanceof HTMLInputElement) return normalize(trigger.value);
  return normalize(trigger.textContent);
}

async function pageFilterOptions(user: ReturnType<typeof userEvent.setup>): Promise<string[]> {
  await user.click(pageFilterTrigger());
  const options = await screen.findAllByRole("option");
  const labels = options.map((option) => normalize(option.textContent));
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("option")).not.toBeInTheDocument(), { timeout: 1000 });
  return labels;
}

async function selectPageFilter(user: ReturnType<typeof userEvent.setup>, label: string): Promise<void> {
  await user.click(pageFilterTrigger());
  await user.click(await screen.findByRole("option", { name: label }));
  await waitFor(() => expect(pageFilterLabel()).toBe(label), { timeout: 1000 });
}

function issueCountText(): string {
  return normalize(screen.getByText(/显示 \d+\/\d+ 个问题/).textContent);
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

function issueRow(container: HTMLElement, message: string): HTMLElement {
  const matches = Array.from(container.querySelectorAll("p")).filter((element) => element.textContent === message);
  if (matches.length !== 1) throw new Error("未找到唯一的问题消息：" + message + "（实际 " + matches.length + "）");
  const row = matches[0]!.closest("li");
  if (!row) throw new Error("问题消息缺少所在行：" + message);
  return row as HTMLElement;
}

function issueSearchInput(): HTMLInputElement {
  const input = screen.queryByLabelText("搜索问题") ?? screen.queryByPlaceholderText(/搜索问题/);
  if (!input) throw new Error("问题区缺少搜索框");
  return input as HTMLInputElement;
}

function expectMessageShown(container: HTMLElement, message: string): void {
  const matches = Array.from(container.querySelectorAll("p")).filter((element) => element.textContent === message);
  expect(matches, "应显示问题：" + message).toHaveLength(1);
}

function expectMessageHidden(message: string): void {
  expect(screen.queryByText(message), "不应显示问题：" + message).not.toBeInTheDocument();
}

beforeEach(() => {
  FakeWorker.instances = [];
  FakeWorker.pending = [];
  FakeWorker.pendingFixes = [];
  localStorage.clear();
  modals.confirm.mockReset();
  toastMock.success.mockReset();
  toastMock.error.mockReset();
  toastMock.info.mockReset();
  toastMock.loading.mockReset();
  toastMock.dismiss.mockReset();
  downloads.downloadBytes.mockReset();
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  installClipboardSpy();
  vi.stubGlobal("Worker", FakeWorker);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  FakeWorker.instances = [];
  FakeWorker.pending = [];
  FakeWorker.pendingFixes = [];
});

describe("AC-02 Excel 工作表筛选", () => {
  it("AC-02 Excel 选项为全部加去重后按首现顺序的工作表，选中后只显示该工作表问题", async () => {
    const issues: LintIssue[] = [
      { ruleId: "xlsx-gridlines", severity: "warning", message: "网格线 Sheet2", location: { sheet: "Sheet2" } },
      { ruleId: "xlsx-metadata", severity: "info", message: "文档属性缺少标题" },
      {
        ruleId: "xlsx-cell-errors",
        severity: "error",
        message: "公式错误 Sheet1",
        location: { sheet: "Sheet1", cell: "A1" },
      },
      { ruleId: "xlsx-gridlines", severity: "warning", message: "网格线 Sheet1", location: { sheet: "Sheet1" } },
      { ruleId: "xlsx-metadata", severity: "info", message: "工作簿结构问题", location: { part: "xl/workbook.xml" } },
      { ruleId: "xlsx-cell-errors", severity: "error", message: "公式错误 Sheet2", location: { sheet: "Sheet2" } },
    ];
    const { container } = render(<DocLintPage />);
    await loadReport(container, makeReport("xlsx", "sheets.xlsx", issues));

    expect(issueCountText()).toBe("显示 6/6 个问题");
    expect(pageFilterLabel()).toBe("全部");
    expect(screen.queryByRole("button", { name: "清除筛选" })).not.toBeInTheDocument();

    const user = setupUser();
    expect(await pageFilterOptions(user)).toEqual(["全部", "Sheet2", "Sheet1"]);

    await selectPageFilter(user, "Sheet2");
    expect(pageFilterLabel()).toBe("Sheet2");
    expect(issueCountText()).toBe("显示 2/6 个问题");
    expect(screen.getByRole("button", { name: "清除筛选" })).toBeInTheDocument();
    expectMessageShown(container, "网格线 Sheet2");
    expectMessageShown(container, "公式错误 Sheet2");
    expectMessageHidden("网格线 Sheet1");
    expectMessageHidden("公式错误 Sheet1");
    expectMessageHidden("文档属性缺少标题");
    expectMessageHidden("工作簿结构问题");
    fireEvent.click(within(issueRow(container, "网格线 Sheet2")).getByRole("button", { name: "复制位置" }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith("Sheet2"));

    await selectPageFilter(user, "Sheet1");
    expect(pageFilterLabel()).toBe("Sheet1");
    expect(issueCountText()).toBe("显示 2/6 个问题");
    expectMessageShown(container, "网格线 Sheet1");
    expectMessageShown(container, "公式错误 Sheet1");
    expectMessageHidden("网格线 Sheet2");
    expectMessageHidden("公式错误 Sheet2");
    expectMessageHidden("工作簿结构问题");
    expect(screen.getByText("Sheet1 · A1")).toBeInTheDocument();

    fireEvent.click(within(issueRow(container, "公式错误 Sheet1")).getByRole("button", { name: "复制位置" }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith("Sheet1 · A1"));

    fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
    expect(pageFilterLabel()).toBe("全部");
    expect(issueCountText()).toBe("显示 6/6 个问题");
    expect(screen.queryByRole("button", { name: "清除筛选" })).not.toBeInTheDocument();
    for (const issue of issues) expectMessageShown(container, issue.message);
  });

  it("AC-02 页筛选与严重度、可修复、搜索（原始 message 与位置文本）AND 组合，空状态与清除入口正确", async () => {
    const issues: LintIssue[] = [
      {
        ruleId: "xlsx-gridlines",
        severity: "warning",
        message: "网格线未隐藏（汇总）",
        location: { sheet: "汇总表" },
      },
      {
        ruleId: "xlsx-gridlines",
        severity: "warning",
        message: "网格线未隐藏（明细）",
        location: { sheet: "明细表" },
      },
      {
        ruleId: "xlsx-cell-errors",
        severity: "error",
        message: "公式错误值（汇总）",
        location: { sheet: "汇总表", cell: "A1" },
      },
      {
        ruleId: "xlsx-cell-errors",
        severity: "error",
        message: "公式错误值（明细）",
        location: { sheet: "明细表" },
      },
      { ruleId: "xlsx-metadata", severity: "info", message: "文档属性缺少标题" },
    ];
    const { container } = render(<DocLintPage />);
    await loadReport(container, makeReport("xlsx", "filter-and.xlsx", issues));

    const user = setupUser();
    expect(await pageFilterOptions(user)).toEqual(["全部", "汇总表", "明细表"]);
    await selectPageFilter(user, "汇总表");
    expect(issueCountText()).toBe("显示 2/5 个问题");
    expectMessageShown(container, "网格线未隐藏（汇总）");
    expectMessageShown(container, "公式错误值（汇总）");
    expectMessageHidden("网格线未隐藏（明细）");
    expectMessageHidden("公式错误值（明细）");
    expectMessageHidden("文档属性缺少标题");

    const search = issueSearchInput();
    fireEvent.change(search, { target: { value: "汇总表" } });
    expect(issueCountText()).toBe("显示 2/5 个问题");
    fireEvent.change(search, { target: { value: "公式错误值（汇总）" } });
    expect(issueCountText()).toBe("显示 1/5 个问题");
    expectMessageShown(container, "公式错误值（汇总）");
    expectMessageHidden("网格线未隐藏（汇总）");

    fireEvent.change(search, { target: { value: "明细表" } });
    expect(issueCountText()).toBe("显示 0/5 个问题");
    expect(screen.getByText(STATE_COPY["no-results"].title)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: STATE_COPY["no-results"].action }));
    expect(pageFilterLabel()).toBe("全部");
    expect(search).toHaveValue("");
    expect(issueCountText()).toBe("显示 5/5 个问题");
    expect(screen.queryByRole("button", { name: "清除筛选" })).not.toBeInTheDocument();
    for (const issue of issues) expectMessageShown(container, issue.message);

    await selectPageFilter(user, "汇总表");
    fireEvent.click(summaryTile("警告"));
    expect(issueCountText()).toBe("显示 1/5 个问题");
    expectMessageShown(container, "网格线未隐藏（汇总）");
    expectMessageHidden("公式错误值（汇总）");

    fireEvent.click(summaryTile("可修复"));
    expect(issueCountText()).toBe("显示 1/5 个问题");
    expectMessageShown(container, "网格线未隐藏（汇总）");

    fireEvent.click(summaryTile("警告"));
    expect(issueCountText()).toBe("显示 1/5 个问题");
    expectMessageShown(container, "网格线未隐藏（汇总）");
    expectMessageHidden("公式错误值（汇总）");

    fireEvent.click(summaryTile("错误"));
    expect(issueCountText()).toBe("显示 0/5 个问题");
    expect(screen.getByText(STATE_COPY["no-results"].title)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
    expect(pageFilterLabel()).toBe("全部");
    expect(issueCountText()).toBe("显示 5/5 个问题");
    expect(screen.queryByRole("button", { name: "清除筛选" })).not.toBeInTheDocument();
  });
});

describe("AC-02 PowerPoint 页码筛选", () => {
  it("AC-02 选项为全部加升序页码，媒体与文档级只在全部显示，位置文本与复制保持第 N 页", async () => {
    const issues: LintIssue[] = [
      { ruleId: "pptx-transitions", severity: "error", message: "切换效果问题（第1页）", location: { slide: 1 } },
      { ruleId: "pptx-notes", severity: "info", message: "备注问题（第3页）", location: { slide: 3 } },
      { ruleId: "pptx-alignment", severity: "warning", message: "对齐问题（第2页）", location: { slide: 2 } },
      {
        ruleId: "pptx-picture-weight",
        severity: "info",
        message: "图片问题",
        location: { part: "ppt/media/image1.png" },
      },
      { ruleId: "pptx-metadata", severity: "info", message: "文档属性问题" },
      { ruleId: "pptx-transitions", severity: "error", message: "切换效果问题（第2页）", location: { slide: 2 } },
    ];
    const { container } = render(<DocLintPage />);
    await loadReport(container, makeReport("pptx", "slides.pptx", issues));

    expect(issueCountText()).toBe("显示 6/6 个问题");
    expect(pageFilterLabel()).toBe("全部");
    expectMessageShown(container, "图片问题");
    expectMessageShown(container, "文档属性问题");

    const user = setupUser();
    expect(await pageFilterOptions(user)).toEqual(["全部", "第 1 页", "第 2 页", "第 3 页"]);

    await selectPageFilter(user, "第 2 页");
    expect(issueCountText()).toBe("显示 2/6 个问题");
    expectMessageShown(container, "对齐问题（第2页）");
    expectMessageShown(container, "切换效果问题（第2页）");
    expectMessageHidden("切换效果问题（第1页）");
    expectMessageHidden("备注问题（第3页）");
    expectMessageHidden("图片问题");
    expectMessageHidden("文档属性问题");
    expect(screen.getAllByText("第 2 页")).toHaveLength(2);

    fireEvent.click(within(issueRow(container, "对齐问题（第2页）")).getByRole("button", { name: "复制位置" }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith("第 2 页"));

    await selectPageFilter(user, "全部");
    expect(issueCountText()).toBe("显示 6/6 个问题");
    expect(screen.queryByRole("button", { name: "清除筛选" })).not.toBeInTheDocument();
  });
});

describe("AC-02 PDF 页码筛选", () => {
  it("AC-02 仅 page:N 生成升序页码选项，catalog/info/trailer 只在全部显示，位置文本与复制保持 page:N", async () => {
    const issues: LintIssue[] = [
      {
        ruleId: "pdf-embedded-fonts",
        severity: "warning",
        message: "嵌入字体问题（第3页）",
        location: { part: "page:3" },
      },
      { ruleId: "pdf-metadata", severity: "info", message: "文档元数据问题", location: { part: "catalog" } },
      { ruleId: "pdf-bookmarks", severity: "info", message: "书签问题", location: { part: "info" } },
      {
        ruleId: "pdf-embedded-fonts",
        severity: "warning",
        message: "嵌入字体问题（第1页）",
        location: { part: "page:1" },
      },
      { ruleId: "pdf-annotations", severity: "warning", message: "注释问题（第3页）", location: { part: "page:3" } },
      { ruleId: "pdf-javascript", severity: "info", message: "脚本问题", location: { part: "trailer" } },
    ];
    const { container } = render(<DocLintPage />);
    await loadReport(container, makeReport("pdf", "document.pdf", issues));

    expect(issueCountText()).toBe("显示 6/6 个问题");
    expect(pageFilterLabel()).toBe("全部");
    for (const message of ["文档元数据问题", "书签问题", "脚本问题"]) expectMessageShown(container, message);

    const user = setupUser();
    expect(await pageFilterOptions(user)).toEqual(["全部", "第 1 页", "第 3 页"]);

    await selectPageFilter(user, "第 3 页");
    expect(issueCountText()).toBe("显示 2/6 个问题");
    expectMessageShown(container, "嵌入字体问题（第3页）");
    expectMessageShown(container, "注释问题（第3页）");
    expectMessageHidden("嵌入字体问题（第1页）");
    expectMessageHidden("文档元数据问题");
    expectMessageHidden("书签问题");
    expectMessageHidden("脚本问题");
    expect(screen.getAllByText("page:3")).toHaveLength(2);

    fireEvent.click(within(issueRow(container, "嵌入字体问题（第3页）")).getByRole("button", { name: "复制位置" }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith("page:3"));

    await selectPageFilter(user, "第 1 页");
    expect(issueCountText()).toBe("显示 1/6 个问题");
    expectMessageShown(container, "嵌入字体问题（第1页）");
    expectMessageHidden("嵌入字体问题（第3页）");
    expect(screen.getByText("page:1")).toBeInTheDocument();

    fireEvent.click(within(issueRow(container, "嵌入字体问题（第1页）")).getByRole("button", { name: "复制位置" }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith("page:1"));

    fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
    const search = issueSearchInput();
    fireEvent.change(search, { target: { value: "page:3" } });
    expect(issueCountText()).toBe("显示 2/6 个问题");
    expectMessageShown(container, "嵌入字体问题（第3页）");
    expectMessageShown(container, "注释问题（第3页）");
  });

  it("AC-02 前导零页号 page:01 与 page:1 同属第 1 页，选中后均可见且位置文本保持原文", async () => {
    const issues: LintIssue[] = [
      {
        ruleId: "pdf-embedded-fonts",
        severity: "warning",
        message: "前导零页号问题",
        location: { part: "page:01" },
      },
      {
        ruleId: "pdf-embedded-fonts",
        severity: "warning",
        message: "普通第一页问题",
        location: { part: "page:1" },
      },
      { ruleId: "pdf-bookmarks", severity: "info", message: "第三页问题", location: { part: "page:3" } },
    ];
    const { container } = render(<DocLintPage />);
    await loadReport(container, makeReport("pdf", "leading-zero.pdf", issues));

    const user = setupUser();
    expect(await pageFilterOptions(user)).toEqual(["全部", "第 1 页", "第 3 页"]);

    await selectPageFilter(user, "第 1 页");
    expect(issueCountText()).toBe("显示 2/3 个问题");
    expectMessageShown(container, "前导零页号问题");
    expectMessageShown(container, "普通第一页问题");
    expectMessageHidden("第三页问题");
    expect(screen.getByText("page:01")).toBeInTheDocument();
    expect(screen.getByText("page:1")).toBeInTheDocument();

    fireEvent.click(within(issueRow(container, "前导零页号问题")).getByRole("button", { name: "复制位置" }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith("page:01"));
  });
});

describe("AC-02 无页/工作表值时不渲染控件", () => {
  it("AC-02 Word 文档（part 或空 location）不渲染按页/工作表筛选", async () => {
    const view = render(<DocLintPage />);
    await loadReport(
      view.container,
      makeReport("docx", "word.docx", [
        {
          ruleId: "docx-metadata",
          severity: "info",
          message: "文档属性缺少标题",
          location: { part: "word/document.xml" },
        },
        {
          ruleId: "docx-comments-revisions",
          severity: "warning",
          message: "批注未处理",
          location: { part: "word/comments.xml" },
        },
        { ruleId: "docx-font-family", severity: "warning", message: "字体不一致" },
      ]),
    );
    expect(issueCountText()).toBe("显示 3/3 个问题");
    expect(screen.queryByRole("combobox", { name: "按页/工作表筛选" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("按页/工作表筛选")).not.toBeInTheDocument();
  });

  it("AC-02 只有文档级与 part 问题的 Excel 报告同样不渲染该控件", async () => {
    const view = render(<DocLintPage />);
    await loadReport(
      view.container,
      makeReport("xlsx", "workbook-only.xlsx", [
        {
          ruleId: "xlsx-metadata",
          severity: "info",
          message: "工作簿结构问题",
          location: { part: "xl/workbook.xml" },
        },
        { ruleId: "xlsx-gridlines", severity: "warning", message: "网格线问题" },
      ]),
    );
    expect(issueCountText()).toBe("显示 2/2 个问题");
    expect(screen.queryByRole("combobox", { name: "按页/工作表筛选" })).not.toBeInTheDocument();
  });
});

describe("AC-02 页筛选生命周期", () => {
  it("AC-02 更换或移除文件时页选择重置为全部", async () => {
    const { container } = render(<DocLintPage />);
    await loadReport(
      container,
      makeReport("xlsx", "first.xlsx", [
        { ruleId: "xlsx-gridlines", severity: "warning", message: "第一份 Sheet2 问题", location: { sheet: "Sheet2" } },
        { ruleId: "xlsx-gridlines", severity: "warning", message: "第一份 Sheet1 问题", location: { sheet: "Sheet1" } },
      ]),
    );
    const user = setupUser();
    await selectPageFilter(user, "Sheet2");
    expect(pageFilterLabel()).toBe("Sheet2");
    expect(issueCountText()).toBe("显示 1/2 个问题");

    await replaceFile(
      makeReport("xlsx", "second.xlsx", [
        { ruleId: "xlsx-gridlines", severity: "warning", message: "第二份 Sheet2 问题", location: { sheet: "Sheet2" } },
        { ruleId: "xlsx-gridlines", severity: "warning", message: "第二份 Sheet3 问题", location: { sheet: "Sheet3" } },
      ]),
    );
    await waitFor(() => expect(pageFilterLabel()).toBe("全部"), { timeout: 1000 });
    expect(issueCountText()).toBe("显示 2/2 个问题");
    expectMessageShown(container, "第二份 Sheet2 问题");
    expectMessageShown(container, "第二份 Sheet3 问题");
    expect(screen.queryByRole("button", { name: "清除筛选" })).not.toBeInTheDocument();

    await selectPageFilter(user, "Sheet3");
    expect(issueCountText()).toBe("显示 1/2 个问题");
    modals.confirm.mockResolvedValueOnce(true);
    fireEvent.click(screen.getByRole("button", { name: "移除文件" }));
    await waitFor(() => expect(screen.getByText("拖入文档开始体检")).toBeInTheDocument(), { timeout: 5000 });
    expect(screen.queryByRole("combobox", { name: "按页/工作表筛选" })).not.toBeInTheDocument();

    await loadReport(
      container,
      makeReport("xlsx", "third.xlsx", [
        { ruleId: "xlsx-gridlines", severity: "warning", message: "第三份 Sheet3 问题", location: { sheet: "Sheet3" } },
      ]),
    );
    expect(pageFilterLabel()).toBe("全部");
    expect(issueCountText()).toBe("显示 1/1 个问题");
    expectMessageShown(container, "第三份 Sheet3 问题");
    expect(screen.queryByRole("button", { name: "清除筛选" })).not.toBeInTheDocument();
  });

  it("AC-02 重检更新报告时保留仍存在的页选择，选择消失时重置为全部", async () => {
    const { container } = render(<DocLintPage />);
    await loadReport(
      container,
      makeReport("xlsx", "recheck.xlsx", [
        { ruleId: "xlsx-gridlines", severity: "warning", message: "首轮 Sheet1 问题", location: { sheet: "Sheet1" } },
        { ruleId: "xlsx-gridlines", severity: "warning", message: "首轮 Sheet2 问题", location: { sheet: "Sheet2" } },
      ]),
    );
    const user = setupUser();
    await selectPageFilter(user, "Sheet1");
    expect(issueCountText()).toBe("显示 1/2 个问题");

    FakeWorker.pending.push(
      makeReport("xlsx", "recheck.xlsx", [
        { ruleId: "xlsx-gridlines", severity: "warning", message: "第二轮 Sheet1 问题", location: { sheet: "Sheet1" } },
        { ruleId: "xlsx-gridlines", severity: "warning", message: "第二轮 Sheet3 问题", location: { sheet: "Sheet3" } },
      ]),
    );
    fireEvent.click(screen.getByRole("button", { name: "重新检查" }));
    await waitFor(() => expect(screen.getByText("第二轮 Sheet1 问题")).toBeInTheDocument(), { timeout: 5000 });
    await waitFor(() => expect(pageFilterLabel()).toBe("Sheet1"), { timeout: 1000 });
    expect(issueCountText()).toBe("显示 1/2 个问题");
    expectMessageShown(container, "第二轮 Sheet1 问题");
    expectMessageHidden("第二轮 Sheet3 问题");

    await waitFor(() => expect(screen.getByRole("button", { name: "重新检查" })).not.toBeDisabled(), {
      timeout: 5000,
    });
    FakeWorker.pending.push(
      makeReport("xlsx", "recheck.xlsx", [
        { ruleId: "xlsx-gridlines", severity: "warning", message: "第三轮 Sheet3 问题", location: { sheet: "Sheet3" } },
      ]),
    );
    fireEvent.click(screen.getByRole("button", { name: "重新检查" }));
    await waitFor(() => expect(screen.getByText("第三轮 Sheet3 问题")).toBeInTheDocument(), { timeout: 5000 });
    await waitFor(() => expect(pageFilterLabel()).toBe("全部"), { timeout: 1000 });
    expect(issueCountText()).toBe("显示 1/1 个问题");
    expectMessageShown(container, "第三轮 Sheet3 问题");
    expect(screen.queryByRole("button", { name: "清除筛选" })).not.toBeInTheDocument();
  });

  it("AC-02 确认自动修复后重检仍包含所选工作表时保留选择", async () => {
    const { container } = render(<DocLintPage />);
    await loadReport(
      container,
      makeReport("xlsx", "fix-recheck.xlsx", [
        { ruleId: "xlsx-gridlines", severity: "info", message: "首轮 Sheet1 问题", location: { sheet: "Sheet1" } },
        { ruleId: "xlsx-gridlines", severity: "info", message: "首轮 Sheet2 问题", location: { sheet: "Sheet2" } },
      ]),
    );
    const user = setupUser();
    await selectPageFilter(user, "Sheet1");
    expect(issueCountText()).toBe("显示 1/2 个问题");

    await confirmAutoFix(
      makeReport("xlsx", "fix-recheck-fixed.xlsx", [
        { ruleId: "xlsx-gridlines", severity: "info", message: "修复后 Sheet1 问题", location: { sheet: "Sheet1" } },
        { ruleId: "xlsx-gridlines", severity: "info", message: "修复后 Sheet3 问题", location: { sheet: "Sheet3" } },
      ]),
    );

    await waitFor(() => expect(screen.getByText("修复后 Sheet1 问题")).toBeInTheDocument(), { timeout: 5000 });
    await waitFor(() => expect(pageFilterLabel()).toBe("Sheet1"), { timeout: 1000 });
    expect(issueCountText()).toBe("显示 1/2 个问题");
    expectMessageShown(container, "修复后 Sheet1 问题");
    expectMessageHidden("修复后 Sheet3 问题");
    expect(screen.getByRole("button", { name: "清除筛选" })).toBeInTheDocument();
  });

  it("AC-02 确认自动修复后重检不再包含所选工作表时重置为全部", async () => {
    const { container } = render(<DocLintPage />);
    await loadReport(
      container,
      makeReport("xlsx", "fix-recheck.xlsx", [
        { ruleId: "xlsx-gridlines", severity: "info", message: "首轮 Sheet1 问题", location: { sheet: "Sheet1" } },
        { ruleId: "xlsx-gridlines", severity: "info", message: "首轮 Sheet2 问题", location: { sheet: "Sheet2" } },
      ]),
    );
    const user = setupUser();
    await selectPageFilter(user, "Sheet1");
    expect(issueCountText()).toBe("显示 1/2 个问题");

    await confirmAutoFix(
      makeReport("xlsx", "fix-recheck-fixed.xlsx", [
        { ruleId: "xlsx-gridlines", severity: "info", message: "修复后 Sheet3 问题", location: { sheet: "Sheet3" } },
      ]),
    );

    await waitFor(() => expect(screen.getByText("修复后 Sheet3 问题")).toBeInTheDocument(), { timeout: 5000 });
    await waitFor(() => expect(pageFilterLabel()).toBe("全部"), { timeout: 1000 });
    expect(issueCountText()).toBe("显示 1/1 个问题");
    expectMessageShown(container, "修复后 Sheet3 问题");
    expect(screen.queryByRole("button", { name: "清除筛选" })).not.toBeInTheDocument();
  });
});

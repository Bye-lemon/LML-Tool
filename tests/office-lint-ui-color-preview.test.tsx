import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RULE_BY_ID } from "@/lib/office-lint/engine";
import type { FileFormat, LintIssue, LintReport } from "@/lib/office-lint/types";
import { CartesianChart } from "@/components/charts/CartesianChart";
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

class FakeWorker {
  static instances: FakeWorker[] = [];
  static pending: LintReport[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  postMessage = vi.fn(() => {
    const report = FakeWorker.pending.shift();
    if (!report) return;
    setTimeout(() => {
      this.onmessage?.({ data: { kind: "result", result: report } } as MessageEvent);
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

async function loadReport(container: HTMLElement, report: LintReport): Promise<void> {
  FakeWorker.pending.push(report);
  const input = container.querySelector('input[type="file"]');
  if (!input) throw new Error("未找到文件输入控件");
  const file = new File([Uint8Array.from([1, 2, 3, 4])], report.fileName, { type: mimeFor(report.fileName) });
  fireEvent.change(input, { target: { files: [file] } });
  await waitFor(() => expect(screen.getByText(/条规则 · 用时/)).toBeInTheDocument(), { timeout: 5000 });
}

function issueSearchInput(): HTMLInputElement {
  const input = screen.queryByLabelText("搜索问题") ?? screen.queryByPlaceholderText(/搜索问题/);
  if (!input) throw new Error("问题区缺少搜索框");
  return input as HTMLInputElement;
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

function messageElement(container: HTMLElement, message: string): HTMLElement {
  const matches = Array.from(container.querySelectorAll("p")).filter((element) => element.textContent === message);
  if (matches.length !== 1) throw new Error("未找到唯一的问题消息：" + message + "（实际 " + matches.length + "）");
  return matches[0] as HTMLElement;
}

function normalizeColor(value: string): string | null {
  const trimmed = value.trim();
  const hex = trimmed.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const body =
      hex[1]!.length === 3
        ? hex[1]!
            .split("")
            .map((part) => part + part)
            .join("")
        : hex[1]!;
    return body.toUpperCase();
  }
  const rgb = trimmed.match(/^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i);
  if (rgb) {
    return [rgb[1]!, rgb[2]!, rgb[3]!]
      .map((channel) => Number(channel).toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase();
  }
  return null;
}

function swatchBackground(element: HTMLElement): string | null {
  const style = element.getAttribute("style") ?? "";
  const inline = element.style.backgroundColor || element.style.background || "";
  const matched = style.match(/background(?:-color)?\s*:\s*([^;]+)/i);
  return normalizeColor(inline) ?? (matched ? normalizeColor(matched[1]!) : null);
}

function expectSwatch(swatch: Element | null, hex: string): void {
  if (!swatch) throw new Error("缺少颜色色块 " + hex);
  const element = swatch as HTMLElement;
  expect(element.getAttribute("data-color-swatch")).toBe("#" + hex.toUpperCase());
  expect(element.getAttribute("aria-hidden")).toBe("true");
  expect((element.textContent ?? "").trim()).toBe("");
  expect(swatchBackground(element)).toBe(hex.toUpperCase());
}

function nextTextAfter(element: Element, root: HTMLElement): string {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    if (element.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) {
      const text = (node.textContent ?? "").trim();
      if (text) return text;
    }
    node = walker.nextNode();
  }
  return "";
}

function expectSwatchBeforeText(paragraph: HTMLElement, swatch: Element, token: string): void {
  const text = nextTextAfter(swatch, paragraph);
  expect(text, "色块后应紧跟颜色 token " + token).toMatch(new RegExp("^" + token, "i"));
}

function expectSwatchBeforeLabelText(label: Element, swatch: Element): void {
  const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    if ((node.textContent ?? "").trim()) {
      const follows = Boolean(swatch.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING);
      expect(follows, "色块应位于刻度标签文本之前").toBe(true);
      return;
    }
    node = walker.nextNode();
  }
  throw new Error("刻度标签缺少文本");
}

function classTokens(element: Element): string[] {
  return Array.from(element.classList);
}

const COLOR_CLASS =
  /^(?:[a-z0-9-]+:)*(?:text-(?:foreground|muted-foreground|destructive|success|warning|primary|secondary|accent|link|card-foreground|popover-foreground|text-disabled|white|black|current|inherit|transparent)(?:\/\d+)?|text-\[#[0-9a-f]+\])$/i;

function textColorClasses(element: Element): string[] {
  return classTokens(element).filter((token) => COLOR_CLASS.test(token));
}

function hasDisabledTextToken(element: Element): boolean {
  return classTokens(element).some((token) => /(?:^|:)text-text-disabled$/.test(token));
}

function hasDisabledColor(child: Element, tile: Element): boolean {
  if (hasDisabledTextToken(child)) return true;
  if (textColorClasses(child).length === 0 && hasDisabledTextToken(tile)) return true;
  return false;
}

function commonAncestor(elements: Element[]): Element {
  let node: Element | null = elements[0]!.parentElement;
  while (node) {
    if (elements.every((element) => node!.contains(element))) return node;
    node = node.parentElement;
  }
  throw new Error("未找到共同祖先");
}

function tileGroupAttribute(tile: Element, grid: Element): string | null {
  let node: Element | null = tile;
  while (node && node !== grid) {
    const value = node.getAttribute("data-tile-group");
    if (value) return value;
    node = node.parentElement;
  }
  return null;
}

beforeEach(() => {
  FakeWorker.instances = [];
  FakeWorker.pending = [];
  localStorage.clear();
  modals.confirm.mockReset();
  toastMock.success.mockReset();
  toastMock.error.mockReset();
  toastMock.info.mockReset();
  toastMock.loading.mockReset();
  toastMock.dismiss.mockReset();
  downloads.downloadBytes.mockReset();
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText, readText: vi.fn().mockResolvedValue("") },
  });
  vi.stubGlobal("Worker", FakeWorker);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  FakeWorker.instances = [];
  FakeWorker.pending = [];
});

describe("AC-01 问题消息的行内颜色预览", () => {
  it("AC-01 xlsx-color-count 的每个颜色 token 前渲染对应色块，非颜色文本与 detail 不插色块", async () => {
    const colorMessage = "本页使用了 4 种非中性色：FF0000、00FF00、0000FF、FF00FF";
    const infoMessage = "本页没有使用蓝色系主色，默认要求为蓝色系。";
    const errorMessage = "公式错误 1.23457e+11，详见 C:\\Documents\\report.xlsx 或 a@b.com，版本 v1.2.3，编号 ABCDEF。";
    const otherRuleMessage = "本页使用了 5 种非中性色：FF0000、00FF00、0000FF、FF00FF、FFA500";
    const report = makeReport("xlsx", "colors.xlsx", [
      {
        ruleId: "xlsx-color-count",
        severity: "warning",
        message: colorMessage,
        location: { sheet: "Sheet1" },
      },
      {
        ruleId: "xlsx-color-count",
        severity: "info",
        message: infoMessage,
        location: { sheet: "Sheet1" },
        detail: "原始颜色：FF0000、00FF00",
      },
      {
        ruleId: "xlsx-cell-errors",
        severity: "error",
        message: errorMessage,
        location: { sheet: "Sheet1", cell: "A1" },
      },
      {
        ruleId: "xlsx-font-size-count",
        severity: "warning",
        message: otherRuleMessage,
        location: { sheet: "Sheet1" },
      },
    ]);
    const { container } = render(<DocLintPage />);
    await loadReport(container, report);

    const colorParagraph = messageElement(container, colorMessage);
    const swatches = Array.from(colorParagraph.querySelectorAll("[data-color-swatch]"));
    const tokens = ["FF0000", "00FF00", "0000FF", "FF00FF"];
    expect(swatches).toHaveLength(tokens.length);
    expect(swatches.map((swatch) => swatch.getAttribute("data-color-swatch"))).toEqual(
      tokens.map((token) => "#" + token),
    );
    swatches.forEach((swatch, index) => {
      expectSwatch(swatch, tokens[index]!);
      expectSwatchBeforeText(colorParagraph, swatch, tokens[index]!);
    });
    expect(colorParagraph.textContent).toBe(colorMessage);

    const infoParagraph = messageElement(container, infoMessage);
    expect(infoParagraph.querySelectorAll("[data-color-swatch]")).toHaveLength(0);
    expect(infoParagraph.textContent).toBe(infoMessage);

    const errorParagraph = messageElement(container, errorMessage);
    expect(errorParagraph.querySelectorAll("[data-color-swatch]")).toHaveLength(0);
    expect(errorParagraph.textContent).toBe(errorMessage);
    expect(screen.getByText(errorMessage)).toBeInTheDocument();

    const otherParagraph = messageElement(container, otherRuleMessage);
    expect(otherParagraph.querySelectorAll("[data-color-swatch]")).toHaveLength(0);
    expect(otherParagraph.textContent).toBe(otherRuleMessage);

    const detail = container.querySelector("pre");
    expect(detail?.textContent ?? "").toContain("原始颜色：FF0000、00FF00");
    expect(container.querySelectorAll("pre [data-color-swatch]")).toHaveLength(0);
    expect(container.querySelectorAll("[data-color-swatch]")).toHaveLength(tokens.length);

    const search = issueSearchInput();
    // AC-01/AC-05: 搜索匹配原始 message，用只属于 colorMessage 的唯一子串。
    fireEvent.change(search, { target: { value: "本页使用了 4 种非中性色" } });
    expect(visibleIssues()).toBe(1);
    fireEvent.change(search, { target: { value: "1.23457e+11" } });
    expect(visibleIssues()).toBe(1);
    fireEvent.change(search, { target: { value: "" } });
    expect(visibleIssues()).toBe(4);
  });

  it("AC-01 pptx-color-count 与 docx-color-count 的颜色列表同样渲染色块", async () => {
    const cases: Array<{
      file: string;
      format: FileFormat;
      ruleId: string;
      message: string;
      location: LintIssue["location"];
    }> = [
      {
        file: "deck.pptx",
        format: "pptx",
        ruleId: "pptx-color-count",
        message: "第 1 页使用了 4 种非中性色：FF0000、00FF00、0000FF、FF00FF",
        location: { slide: 1 },
      },
      {
        file: "word.docx",
        format: "docx",
        ruleId: "docx-color-count",
        message: "正文使用了 4 种非中性色：FF0000、00FF00、0000FF、FF00FF",
        location: { part: "word/document.xml" },
      },
    ];
    for (const entry of cases) {
      const view = render(<DocLintPage />);
      await loadReport(
        view.container,
        makeReport(entry.format, entry.file, [
          { ruleId: entry.ruleId, severity: "warning", message: entry.message, location: entry.location },
        ]),
      );
      const paragraph = messageElement(view.container, entry.message);
      const swatches = Array.from(paragraph.querySelectorAll("[data-color-swatch]"));
      expect(swatches, entry.ruleId).toHaveLength(4);
      expect(swatches.map((swatch) => swatch.getAttribute("data-color-swatch"))).toEqual([
        "#FF0000",
        "#00FF00",
        "#0000FF",
        "#FF00FF",
      ]);
      swatches.forEach((swatch) => expectSwatch(swatch, (swatch.getAttribute("data-color-swatch") ?? "").slice(1)));
      expect(paragraph.textContent).toBe(entry.message);
      cleanup();
    }
  });

  it("AC-01 颜色列表截断与大小写 token 仍只给列出的颜色渲染色块", async () => {
    const truncatedMessage = "本页使用了 8 种非中性色：0000FF、FF0000、00FF00、FF00FF、FFA500、800000 等 8 项";
    const lowercaseMessage = "本页使用了 2 种非中性色：ff0000、00aaFF";
    const { container } = render(<DocLintPage />);
    await loadReport(
      container,
      makeReport("xlsx", "truncated.xlsx", [
        {
          ruleId: "xlsx-color-count",
          severity: "warning",
          message: truncatedMessage,
          location: { sheet: "Sheet1" },
        },
        {
          ruleId: "xlsx-color-count",
          severity: "info",
          message: lowercaseMessage,
          location: { sheet: "Sheet1" },
        },
      ]),
    );

    const truncated = messageElement(container, truncatedMessage);
    const truncatedSwatches = Array.from(truncated.querySelectorAll("[data-color-swatch]"));
    expect(truncatedSwatches).toHaveLength(6);
    expect(truncatedSwatches.map((swatch) => swatch.getAttribute("data-color-swatch"))).toEqual([
      "#0000FF",
      "#FF0000",
      "#00FF00",
      "#FF00FF",
      "#FFA500",
      "#800000",
    ]);
    expect(truncated.textContent).toBe(truncatedMessage);

    const lowercase = messageElement(container, lowercaseMessage);
    const lowercaseSwatches = Array.from(lowercase.querySelectorAll("[data-color-swatch]"));
    expect(lowercaseSwatches.map((swatch) => swatch.getAttribute("data-color-swatch"))).toEqual(["#FF0000", "#00AAFF"]);
    lowercaseSwatches.forEach((swatch) =>
      expectSwatch(swatch, (swatch.getAttribute("data-color-swatch") ?? "").slice(1)),
    );
    expect(lowercase.textContent).toBe(lowercaseMessage);
    expect(container.querySelectorAll("[data-color-swatch]")).toHaveLength(8);
  });
});

describe("AC-02 概览颜色分布图的颜色标签色块", () => {
  it("AC-02 颜色分布图每个 #RRGGBB 标签前有色块，字号分布图与共享默认图表无颜色色块", async () => {
    const colors = ["#FF0000", "#0000FF", "#00FF00", "#FFA500", "#800000"];
    const report = makeReport("xlsx", "charts.xlsx", [], {
      styleSummary: {
        fontSize: [
          { label: "12pt", count: 2 },
          { label: "16pt", count: 1 },
        ],
        colors: colors.map((label) => ({ label, count: 1 })),
      },
    });
    const { container } = render(<DocLintPage />);
    await loadReport(container, report);

    const colorSection = screen.getByText("颜色分布").parentElement;
    const fontSection = screen.getByText("字号分布").parentElement;
    if (!colorSection || !fontSection) throw new Error("未找到分布图容器");

    const colorChart = colorSection.querySelector('[aria-roledescription="chart"]');
    expect(colorChart, "颜色分布图仍应保留 aria-roledescription=chart").not.toBeNull();
    expect(colorChart).toHaveAttribute("aria-label", "颜色分布");
    const colorLabels = Array.from(colorSection.querySelectorAll("[data-chart-tick-label]"));
    expect(colorLabels, "颜色分布图应启用 HTML 刻度标签").toHaveLength(colors.length);
    for (const color of colors) {
      const label = colorSection.querySelector('[data-chart-tick-label="' + color + '"]');
      expect(label, "缺少刻度标签 " + color).not.toBeNull();
      expect(label!.textContent).toBe(color);
      const swatch = label!.querySelector('[data-color-swatch="' + color + '"]');
      expect(swatch, "缺少标签色块 " + color).not.toBeNull();
      expectSwatch(swatch, color.slice(1));
      expectSwatchBeforeLabelText(label!, swatch!);
    }
    expect(container.querySelectorAll("[data-color-swatch]")).toHaveLength(colors.length);

    const fontChart = fontSection.querySelector('[aria-roledescription="chart"]');
    expect(fontChart, "字号分布图仍应保留 aria-roledescription=chart").not.toBeNull();
    expect(fontChart).toHaveAttribute("aria-label", "字号分布");
    expect(fontSection.querySelectorAll("[data-color-swatch]")).toHaveLength(0);
    expect(fontSection.querySelectorAll("[data-chart-tick-label]")).toHaveLength(0);
  });

  it("AC-02 共享 CartesianChart 默认不启用 HTML 颜色刻度标签", () => {
    const { container } = render(
      <CartesianChart
        height={140}
        ariaLabel="默认图表"
        data={[
          { label: "#FF0000", count: 2 },
          { label: "#0000FF", count: 1 },
        ]}
        x={{ key: "label" }}
        y={{ integer: true }}
        series={[{ key: "count", label: "出现次数", kind: "bar" }]}
      />,
    );
    expect(container.querySelector('[aria-roledescription="chart"]')).not.toBeNull();
    expect(container.querySelectorAll("[data-color-swatch]")).toHaveLength(0);
    expect(container.querySelectorAll("[data-chart-tick-label]")).toHaveLength(0);
  });
});

const TILE_ISSUES: LintIssue[] = [
  { ruleId: "xlsx-gridlines", severity: "warning", message: "未隐藏网格线。", location: { sheet: "Sheet1" } },
  { ruleId: "xlsx-metadata", severity: "info", message: "文档属性缺少标题。" },
  { ruleId: "xlsx-cell-errors", severity: "error", message: "公式错误值。", location: { sheet: "Sheet1", cell: "A1" } },
  {
    ruleId: "xlsx-color-count",
    severity: "warning",
    message: "本页使用了 4 种非中性色：FF0000、00FF00、0000FF、FF00FF",
    location: { sheet: "Sheet1" },
  },
  { ruleId: "xlsx-default-sheet-name", severity: "warning", message: "工作表仍使用默认名称。" },
];

describe("AC-03 统计磁贴视觉改版", () => {
  it("AC-03 四个磁贴保留按钮语义、归一化文本与筛选行为（严重度多选，可修复 AND）", async () => {
    const { container } = render(<DocLintPage />);
    await loadReport(container, makeReport("xlsx", "tiles.xlsx", TILE_ISSUES));

    const expected: Record<string, number> = { 错误: 1, 警告: 3, 提示: 1, 可修复: 2 };
    for (const label of ["错误", "警告", "提示", "可修复"]) {
      const tile = summaryTile(label);
      expect(tile).toHaveAttribute("aria-pressed", "false");
      expect(tile).toHaveAccessibleName(new RegExp(label));
      expect((tile.textContent ?? "").replace(/\s+/g, "")).toBe(label + expected[label]);
    }
    expect(summaryTileCount("错误")).toBe(1);
    expect(summaryTileCount("警告")).toBe(3);
    expect(summaryTileCount("提示")).toBe(1);
    expect(summaryTileCount("可修复")).toBe(2);
    expect(visibleIssues()).toBe(5);

    const errorTile = summaryTile("错误");
    const warningTile = summaryTile("警告");
    const infoTile = summaryTile("提示");
    const fixableTile = summaryTile("可修复");

    fireEvent.click(warningTile);
    expect(warningTile).toHaveAttribute("aria-pressed", "true");
    expect(visibleIssues()).toBe(3);
    fireEvent.click(errorTile);
    expect(errorTile).toHaveAttribute("aria-pressed", "true");
    expect(visibleIssues()).toBe(4);
    fireEvent.click(infoTile);
    expect(visibleIssues()).toBe(5);
    fireEvent.click(warningTile);
    expect(warningTile).toHaveAttribute("aria-pressed", "false");
    expect(visibleIssues()).toBe(2);
    fireEvent.click(errorTile);
    expect(visibleIssues()).toBe(1);
    fireEvent.click(infoTile);
    expect(visibleIssues()).toBe(5);

    fireEvent.click(fixableTile);
    expect(fixableTile).toHaveAttribute("aria-pressed", "true");
    expect(visibleIssues()).toBe(2);
    fireEvent.click(warningTile);
    expect(visibleIssues()).toBe(1);
    fireEvent.click(infoTile);
    expect(visibleIssues()).toBe(2);
    fireEvent.click(fixableTile);
    expect(fixableTile).toHaveAttribute("aria-pressed", "false");
    expect(visibleIssues()).toBe(4);
  });

  it("AC-03 视觉令牌：responsive-metrics 网格、分组、圆角/字号/数值样式，无 toggleVariants 与 data-pressed 残留", async () => {
    const pageSource = readFileSync(resolve(process.cwd(), "src/pages/DocLintPage.tsx"), "utf8");
    expect(pageSource, "页面不应再导入或使用 toggleVariants").not.toMatch(/toggleVariants/);
    expect(pageSource, "页面不应残留 data-pressed 死规则").not.toMatch(/data-pressed/);

    const { container } = render(<DocLintPage />);
    await loadReport(container, makeReport("xlsx", "tiles.xlsx", TILE_ISSUES));

    const errorTile = summaryTile("错误");
    const warningTile = summaryTile("警告");
    const infoTile = summaryTile("提示");
    const fixableTile = summaryTile("可修复");
    const tiles = [errorTile, warningTile, infoTile, fixableTile];
    for (let index = 1; index < tiles.length; index += 1) {
      expect(
        Boolean(tiles[index - 1]!.compareDocumentPosition(tiles[index]!) & Node.DOCUMENT_POSITION_FOLLOWING),
        "磁贴顺序应为 错误、警告、提示、可修复",
      ).toBe(true);
    }

    const grid = commonAncestor(tiles);
    expect(grid.classList.contains("responsive-metrics"), "磁贴网格应使用 responsive-metrics").toBe(true);
    expect(grid.className).not.toMatch(/:grid-cols-/);

    for (const tile of tiles) {
      const className = tile.className;
      expect(className).not.toContain("data-pressed");
      expect(className).toMatch(/(?:^|\s)bg-control(?:\s|$)/);
      expect(className).toMatch(/(?:^|\s)border-border(?:\s|$)/);
      expect(className).toMatch(/(?:^|\s)hover:bg-control-hover(?:\s|$)/);
      expect(className).toContain("focus-windows");
      expect(className).not.toMatch(/rounded-(?:lg|xl|2xl|3xl|full)\b/);
      expect(className).toMatch(/(?:^|\s)rounded(?:-(?:sm|md))?(?:\s|$)/);
    }

    const toneByLabel: Record<string, RegExp> = {
      错误: /(?:^|\s)text-destructive(?:\s|\/|$)/,
      警告: /(?:^|\s)text-warning(?:\s|\/|$)/,
      提示: /(?:^|\s)text-muted-foreground(?:\s|\/|$)/,
      可修复: /(?:^|\s)text-success(?:\s|\/|$)/,
    };
    const labels = ["错误", "警告", "提示", "可修复"];
    for (const [index, label] of labels.entries()) {
      const tile = tiles[index]!;
      const icon = tile.querySelector('[aria-hidden="true"]');
      expect(icon, label + " 磁贴应有 aria-hidden 图标").not.toBeNull();
      expect(icon!.className).toMatch(toneByLabel[label]!);

      const labelElement = Array.from(tile.querySelectorAll("*")).find(
        (element) => element.children.length === 0 && element.textContent === label,
      );
      expect(labelElement, label + " 磁贴缺少标签元素").toBeDefined();
      expect(labelElement!.className).toMatch(/(?:^|\s)text-xs(?:\s|$)/);
      expect(labelElement!.className).not.toContain("text-[11px]");

      const numberElement = Array.from(tile.querySelectorAll("*")).find(
        (element) => element.children.length === 0 && element.textContent === String(expectedCount(label)),
      );
      expect(numberElement, label + " 磁贴缺少数字元素").toBeDefined();
      for (const token of ["font-mono", "text-2xl", "font-semibold", "tabular-nums"]) {
        expect(classTokens(numberElement!), label + " 数字缺少 " + token).toContain(token);
      }
    }

    // 三个严重度与可修复分组区分：独立分组容器，或显式 data-tile-group 标记。
    const severityGroup = commonAncestor([errorTile, warningTile, infoTile]);
    const groupedByContainer = !severityGroup.contains(fixableTile);
    const groupAttr = [errorTile, warningTile, infoTile, fixableTile].map((tile) => tileGroupAttribute(tile, grid));
    const groupedByAttribute =
      groupAttr[0] === "severity" &&
      groupAttr[1] === "severity" &&
      groupAttr[2] === "severity" &&
      groupAttr[3] === "fixable";
    expect(groupedByContainer || groupedByAttribute, "三个严重度与可修复应在视觉上分组区分").toBe(true);

    // 激活态：primary 边框 + primary/10 背景，悬停不覆盖激活态。
    fireEvent.click(warningTile);
    expect(warningTile).toHaveAttribute("aria-pressed", "true");
    const activeClass = warningTile.className;
    expect(activeClass).toMatch(/border-primary(?:\/\d+)?(?:\s|$)/);
    expect(activeClass).toMatch(/bg-primary\/10/);
    if (/(?:^|\s)hover:bg-control-hover(?:\s|$)/.test(activeClass)) {
      expect(activeClass, "激活态悬停不应回落到控件悬停背景").toMatch(
        /not-aria-pressed|aria-pressed:hover:bg-primary|hover:bg-primary/,
      );
    }
  });

  it("AC-03 计数为 0 的磁贴禁用且点击不改变筛选，禁用时图标/标签/数字统一落到禁用色", async () => {
    const { container } = render(<DocLintPage />);
    await loadReport(
      container,
      makeReport("xlsx", "disabled.xlsx", [
        {
          ruleId: "xlsx-color-count",
          severity: "warning",
          message: "只有警告。",
          location: { sheet: "Sheet1" },
        },
      ]),
    );

    const disabledLabels = ["错误", "提示", "可修复"];
    for (const label of disabledLabels) {
      const tile = summaryTile(label);
      expect(tile, label + " 磁贴计数为 0 应禁用").toBeDisabled();
      expect(tile).toHaveAttribute("aria-pressed", "false");
      fireEvent.click(tile);
      expect(tile).toHaveAttribute("aria-pressed", "false");
    }
    expect(screen.queryByRole("button", { name: "清除筛选" })).not.toBeInTheDocument();
    expect(visibleIssues()).toBe(1);
    expect(summaryTile("警告")).not.toBeDisabled();

    cleanup();
    const zeroView = render(<DocLintPage />);
    await loadReport(zeroView.container, makeReport("xlsx", "zero.xlsx", []));
    for (const label of ["错误", "警告", "提示", "可修复"]) {
      const tile = summaryTile(label);
      expect(tile, label + " 磁贴计数为 0 应禁用").toBeDisabled();
      const icon = tile.querySelector('[aria-hidden="true"]');
      const labelElement = Array.from(tile.querySelectorAll("*")).find(
        (element) => element.children.length === 0 && element.textContent === label,
      );
      const numberElement = Array.from(tile.querySelectorAll("*")).find(
        (element) => element.children.length === 0 && element.textContent === "0",
      );
      expect(labelElement, label + " 缺少标签元素").toBeDefined();
      expect(numberElement, label + " 缺少数字元素").toBeDefined();
      expect(hasDisabledColor(icon!, tile), label + " 图标应使用禁用色").toBe(true);
      expect(hasDisabledColor(labelElement!, tile), label + " 标签应使用禁用色").toBe(true);
      expect(hasDisabledColor(numberElement!, tile), label + " 数字应使用禁用色").toBe(true);
      for (const element of [tile, icon!, labelElement!, numberElement!]) {
        expect(element.getAttribute("class") ?? "", label + " 不应硬编码颜色").not.toMatch(/#[0-9a-f]{3,8}|\[#/i);
        expect(element.getAttribute("style") ?? "", label + " 不应硬编码行内颜色").not.toMatch(/color|background/i);
      }
    }
  });
});

function expectedCount(label: string): number {
  const counts: Record<string, number> = { 错误: 1, 警告: 3, 提示: 1, 可修复: 2 };
  return counts[label]!;
}

describe("AC-05 兼容与回归", () => {
  it("AC-05 搜索、严重度筛选、复制位置与规则预设行为保持不变", async () => {
    const { container } = render(<DocLintPage />);
    await loadReport(container, makeReport("xlsx", "regression.xlsx", TILE_ISSUES));
    expect(visibleIssues()).toBe(5);

    const search = issueSearchInput();
    fireEvent.change(search, { target: { value: "公式错误值" } });
    expect(visibleIssues()).toBe(1);

    fireEvent.click(summaryTile("警告"));
    expect(visibleIssues()).toBe(0);
    fireEvent.click(summaryTile("错误"));
    expect(visibleIssues()).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: /复制位置/ }));
    const writeText = vi.mocked(navigator.clipboard.writeText);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Sheet1 · A1"));
    expect(toastMock.success).toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
    expect(search).toHaveValue("");
    expect(visibleIssues()).toBe(5);
    expect(screen.queryByRole("button", { name: "清除筛选" })).not.toBeInTheDocument();

    const tab = screen.getByRole("tab", { name: "预设" });
    fireEvent.mouseDown(tab);
    fireEvent.click(tab);
    expect(screen.getByText("对外交付")).toBeInTheDocument();
    expect(screen.getByText("仅格式")).toBeInTheDocument();
  });
});

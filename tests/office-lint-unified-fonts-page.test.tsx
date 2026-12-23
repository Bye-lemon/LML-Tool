import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DocLintPage from "@/pages/DocLintPage";
import { DOCX_MIME, XLSX_MIME, fileFromBytes, xlsxBytes } from "./ux-acceptance-helpers";
import { inlineCell, worksheetXml } from "./xlsx-acceptance-fixtures";
import { loadUnifiedFonts, saveUnifiedFonts } from "@/lib/office-lint/unified-fonts";
import { fontRun, packedFontDocx, runsParagraph, stylesWithFonts } from "./unified-fonts-fixtures";

const DEFAULT_LATIN = "Arial";
const DEFAULT_CJK = "阿里巴巴普惠体";
const CUSTOM_LATIN = "微软雅黑";
const CUSTOM_CJK = "思源黑体";
const CUSTOM_CJK_2 = "Yu Gothic UI";

const modals = vi.hoisted(() => ({ confirm: vi.fn() }));
const pageMocks = vi.hoisted(() => ({
  listSystemFonts: vi.fn(),
  lintCalls: [] as unknown[][],
  fixCalls: [] as unknown[][],
  isTauri: true,
}));

vi.mock("@/components/layout/ConfirmProvider", () => ({ useModals: () => ({ showConfirm: modals.confirm }) }));
vi.mock("@/lib/tauri-commands", () => ({ listSystemFonts: pageMocks.listSystemFonts }));
vi.mock("@/lib/tools-constants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tools-constants")>()),
  isTauriRuntime: () => pageMocks.isTauri,
}));
vi.mock("@/lib/office-lint/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/office-lint/client")>();
  return {
    ...actual,
    lintOfficeFileInWorker: (...args: Parameters<typeof actual.lintOfficeFileInWorker>) => {
      pageMocks.lintCalls.push(args);
      return actual.lintOfficeFileInWorker(...args);
    },
    fixOfficeFileInWorker: (...args: Parameters<typeof actual.fixOfficeFileInWorker>) => {
      pageMocks.fixCalls.push(args);
      return actual.fixOfficeFileInWorker(...args);
    },
  };
});

const INSTALLED_FONTS = [
  {
    name: "微软雅黑 · Regular",
    family: "微软雅黑",
    path: "C:\\Windows\\Fonts\\msyh.ttc",
    fileSize: 1024,
    scope: "system",
  },
  {
    name: "微软雅黑 · Bold",
    family: "微软雅黑",
    path: "C:\\Windows\\Fonts\\msyhbd.ttc",
    fileSize: 1024,
    scope: "system",
  },
  {
    name: "思源黑体 · Regular",
    family: "思源黑体",
    path: "C:\\Windows\\Fonts\\SourceHanSansSC.otf",
    fileSize: 2048,
    scope: "system",
  },
  {
    name: "Arial · Regular",
    family: "Arial",
    path: "C:\\Windows\\Fonts\\arial.ttf",
    fileSize: 512,
    scope: "system",
  },
  {
    name: "Yu Gothic UI · Regular",
    family: "Yu Gothic UI",
    path: "C:\\Windows\\Fonts\\YuGothR.ttc",
    fileSize: 2048,
    scope: "system",
  },
];

let availableFonts = [...INSTALLED_FONTS];

beforeEach(() => {
  localStorage.clear();
  pageMocks.isTauri = true;
  modals.confirm.mockReset();
  modals.confirm.mockResolvedValue(true);
  pageMocks.lintCalls.length = 0;
  pageMocks.fixCalls.length = 0;
  availableFonts = [...INSTALLED_FONTS];
  pageMocks.listSystemFonts.mockReset();
  pageMocks.listSystemFonts.mockImplementation(async () => availableFonts);
});

afterEach(() => {
  cleanup();
});

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function optionPattern(font: string): RegExp {
  return new RegExp("^" + escapeRegExp(font) + "(?:$|\\s|（|\\(|·)");
}

function queryFontControl(name: string): HTMLElement | null {
  return (
    screen.queryByRole("combobox", { name }) ?? screen.queryByRole("textbox", { name }) ?? screen.queryByLabelText(name)
  );
}

async function findFontControl(name: string): Promise<HTMLElement> {
  let found: HTMLElement | null = null;
  await waitFor(
    () => {
      found = queryFontControl(name);
      expect(found, "未找到可访问名为「" + name + "」的字体选择控件").not.toBeNull();
    },
    { timeout: 3000 },
  );
  if (!found) throw new Error("未找到可访问名为「" + name + "」的字体选择控件");
  return found;
}

async function expectNoFontControl(name: string): Promise<void> {
  await waitFor(() => {
    expect(queryFontControl(name), "不应显示可访问名为「" + name + "」的字体选择控件").toBeNull();
  });
}

function controlValue(control: HTMLElement): string {
  if (control instanceof HTMLInputElement || control instanceof HTMLSelectElement) return control.value;
  return control.textContent ?? "";
}

async function expectDisplayedFont(name: string, font: string): Promise<void> {
  await waitFor(
    () => {
      const control = queryFontControl(name);
      expect(control, "未找到可访问名为「" + name + "」的字体选择控件").not.toBeNull();
      if (control) expect(controlValue(control)).toContain(font);
    },
    { timeout: 3000 },
  );
}

async function openFontList(name: string): Promise<HTMLElement> {
  const control = await findFontControl(name);
  await userEvent.click(control);
  return control;
}

async function chooseFont(name: string, font: string): Promise<void> {
  const control = await openFontList(name);
  let option =
    screen.queryByRole("option", { name: new RegExp("^" + escapeRegExp(font) + "$") }) ??
    screen.queryByRole("option", { name: optionPattern(font) });
  if (!option) {
    if (control instanceof HTMLInputElement) {
      await userEvent.clear(control);
      await userEvent.type(control, font);
    } else {
      const search = screen.queryByRole("textbox", { name: new RegExp("搜索.*" + escapeRegExp(name)) });
      if (search) await userEvent.type(search, font);
    }
    option = await screen.findByRole("option", { name: optionPattern(font) });
  }
  await userEvent.click(option);
}

function storedFontKeys(): string[] {
  const keys: string[] = [];
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (key) keys.push(key);
  }
  return keys.filter((key) => key !== "doc-lint-rule-presets" && key !== "doc-lint-disabled-rules");
}

function storedFontPayload(): string {
  return storedFontKeys()
    .map((key) => localStorage.getItem(key) ?? "")
    .join("\n");
}

async function closePopover(): Promise<void> {
  await userEvent.click(screen.getByRole("heading", { name: "文档体检" }));
}

function fontsOfCall(call: unknown[] | undefined): Partial<{ latin: string; cjk: string }> | undefined {
  const options = call?.[3] as { fonts?: Partial<{ latin: string; cjk: string }> } | undefined;
  return options?.fonts;
}

function docxSampleBytes(): Promise<Uint8Array> {
  return packedFontDocx(runsParagraph(fontRun("中文测试", { eastAsia: "SimSun" })));
}

async function loadFileInto(
  view: ReturnType<typeof render>,
  name: string,
  bytes: Uint8Array,
  mime: string,
): Promise<void> {
  const input = view.container.querySelector('input[type="file"]');
  expect(input).not.toBeNull();
  fireEvent.change(input as HTMLInputElement, { target: { files: [fileFromBytes(name, bytes, mime)] } });
}

async function renderWithDocxFile(): Promise<ReturnType<typeof render>> {
  const view = render(<DocLintPage />);
  await loadFileInto(view, "sample.docx", await docxSampleBytes(), DOCX_MIME);
  await waitFor(() => expect(screen.getByText(/显示 \d+\/\d+ 个问题/)).toBeInTheDocument(), { timeout: 20000 });
  return view;
}

describe("AC-02 页面「统一字体」选项与格式自适应", () => {
  it("AC-02 未载入文件时显示可访问名「西文字体」「CJK 字体」两个可搜索控件，选项含已安装 family 去重、默认值与当前值", async () => {
    render(<DocLintPage />);
    const latin = await findFontControl("西文字体");
    const cjk = await findFontControl("CJK 字体");
    expect(latin).toBeInstanceOf(HTMLInputElement);
    expect(cjk).toBeInstanceOf(HTMLInputElement);
    expect(queryFontControl("统一字体")).toBeNull();
    await waitFor(() => expect(pageMocks.listSystemFonts).toHaveBeenCalled());
    await expectDisplayedFont("西文字体", DEFAULT_LATIN);
    await expectDisplayedFont("CJK 字体", DEFAULT_CJK);

    await openFontList("西文字体");
    await waitFor(() =>
      expect(screen.queryAllByRole("option", { name: optionPattern("微软雅黑") }).length).toBeGreaterThan(0),
    );
    expect(screen.getAllByRole("option", { name: /^微软雅黑/ })).toHaveLength(1);
    expect(screen.getAllByRole("option", { name: optionPattern("思源黑体") })).toHaveLength(1);
    expect(screen.getAllByRole("option", { name: optionPattern(DEFAULT_LATIN) })).toHaveLength(1);
    await closePopover();

    await openFontList("CJK 字体");
    await waitFor(() =>
      expect(screen.queryAllByRole("option", { name: optionPattern(DEFAULT_CJK) }).length).toBeGreaterThan(0),
    );
    expect(screen.getAllByRole("option", { name: /^微软雅黑/ })).toHaveLength(1);
    expect(screen.getAllByRole("option", { name: optionPattern("思源黑体") })).toHaveLength(1);
  });

  it("AC-02 载入 xlsx 时只显示一个可搜索控件「统一字体」且值等于 cjk，切回 docx 与移除文件后恢复两个控件并保留值", async () => {
    const view = render(<DocLintPage />);
    await findFontControl("西文字体");
    await findFontControl("CJK 字体");
    await chooseFont("西文字体", CUSTOM_LATIN);
    await chooseFont("CJK 字体", CUSTOM_CJK);
    await expectDisplayedFont("西文字体", CUSTOM_LATIN);
    await expectDisplayedFont("CJK 字体", CUSTOM_CJK);

    const sheet = worksheetXml('<sheetData><row r="1">' + inlineCell("A1", "中文测试") + "</row></sheetData>");
    const xlsx = await xlsxBytes({ sheetXml: sheet, stylesXml: stylesWithFonts(["SimSun", "Wingdings"]) });
    await loadFileInto(view, "sample.xlsx", xlsx, XLSX_MIME);
    await waitFor(() => expect(screen.getByText(/显示 \d+\/\d+ 个问题/)).toBeInTheDocument(), { timeout: 20000 });

    const unified = await findFontControl("统一字体");
    expect(unified).toBeInstanceOf(HTMLInputElement);
    await expectNoFontControl("西文字体");
    await expectNoFontControl("CJK 字体");
    await expectDisplayedFont("统一字体", CUSTOM_CJK);
    expect(controlValue(unified)).not.toContain(CUSTOM_LATIN);

    // 单控件同样可搜索：输入查询词过滤选项。
    await userEvent.click(unified);
    await userEvent.clear(unified);
    await userEvent.type(unified, "Arial");
    await waitFor(() =>
      expect(screen.queryAllByRole("option", { name: optionPattern("Arial") }).length).toBeGreaterThan(0),
    );
    expect(screen.queryByRole("option", { name: optionPattern("微软雅黑") })).toBeNull();
    await userEvent.clear(unified);
    await closePopover();

    await chooseFont("统一字体", CUSTOM_CJK_2);
    await expectDisplayedFont("统一字体", CUSTOM_CJK_2);
    await waitFor(() => expect(storedFontPayload()).toContain(CUSTOM_CJK_2));

    // 切回 Word 后恢复两个控件，值保持（cjk 为单控件里改后的值）。
    await loadFileInto(view, "sample.docx", await docxSampleBytes(), DOCX_MIME);
    await waitFor(() => expect(pageMocks.lintCalls.length).toBeGreaterThanOrEqual(2), { timeout: 20000 });
    await findFontControl("西文字体");
    await findFontControl("CJK 字体");
    await expectNoFontControl("统一字体");
    await expectDisplayedFont("西文字体", CUSTOM_LATIN);
    await expectDisplayedFont("CJK 字体", CUSTOM_CJK_2);

    // 移除文件后恢复两个控件，值保持。
    modals.confirm.mockResolvedValue(true);
    fireEvent.click(screen.getByRole("button", { name: "移除文件" }));
    await findFontControl("西文字体");
    await findFontControl("CJK 字体");
    await expectDisplayedFont("西文字体", CUSTOM_LATIN);
    await expectDisplayedFont("CJK 字体", CUSTOM_CJK_2);
    view.unmount();
  });

  it("AC-02 修改立即持久化、重新挂载后恢复，未安装的默认值与当前值仍显示且可选择", async () => {
    saveUnifiedFonts({ latin: "未安装西文字体", cjk: "未安装CJK字体" });
    const first = render(<DocLintPage />);
    await expectDisplayedFont("西文字体", "未安装西文字体");
    await expectDisplayedFont("CJK 字体", "未安装CJK字体");
    await openFontList("西文字体");
    await waitFor(() =>
      expect(screen.queryAllByRole("option", { name: optionPattern("未安装西文字体") }).length).toBeGreaterThan(0),
    );
    expect(screen.queryAllByRole("option", { name: optionPattern(DEFAULT_LATIN) }).length).toBeGreaterThan(0);
    await closePopover();
    await chooseFont("西文字体", CUSTOM_LATIN);
    await chooseFont("CJK 字体", CUSTOM_CJK);
    await expectDisplayedFont("西文字体", CUSTOM_LATIN);
    await expectDisplayedFont("CJK 字体", CUSTOM_CJK);

    await waitFor(() => {
      const payload = storedFontPayload();
      expect(payload).toContain(CUSTOM_LATIN);
      expect(payload).toContain(CUSTOM_CJK);
    });
    const fontKey = storedFontKeys().find((key) => (localStorage.getItem(key) ?? "").includes(CUSTOM_LATIN));
    expect(fontKey).toBeDefined();
    expect(fontKey).not.toBe("doc-lint-rule-presets");
    expect(fontKey).not.toBe("doc-lint-disabled-rules");

    first.unmount();
    availableFonts = INSTALLED_FONTS.filter((font) => font.family !== CUSTOM_LATIN && font.family !== CUSTOM_CJK);
    render(<DocLintPage />);
    await expectDisplayedFont("西文字体", CUSTOM_LATIN);
    await expectDisplayedFont("CJK 字体", CUSTOM_CJK);

    await openFontList("西文字体");
    await waitFor(() =>
      expect(screen.queryAllByRole("option", { name: optionPattern(CUSTOM_LATIN) }).length).toBeGreaterThan(0),
    );
    expect(screen.queryAllByRole("option", { name: optionPattern(DEFAULT_LATIN) }).length).toBeGreaterThan(0);
    await closePopover();
    await openFontList("CJK 字体");
    await waitFor(() =>
      expect(screen.queryAllByRole("option", { name: optionPattern(CUSTOM_CJK) }).length).toBeGreaterThan(0),
    );
    expect(screen.queryAllByRole("option", { name: optionPattern(DEFAULT_CJK) }).length).toBeGreaterThan(0);

    await chooseFont("西文字体", DEFAULT_LATIN);
    await expectDisplayedFont("西文字体", DEFAULT_LATIN);

    // 未安装的默认值：列表标记未安装，实际选择后显示值与持久化配置同步更新。
    expect(availableFonts.some((font) => font.family === DEFAULT_CJK)).toBe(false);
    await openFontList("CJK 字体");
    await waitFor(() =>
      expect(
        screen.queryAllByRole("option", {
          name: new RegExp("^" + escapeRegExp(DEFAULT_CJK) + "（未安装）$"),
        }).length,
      ).toBeGreaterThan(0),
    );
    await closePopover();
    await chooseFont("CJK 字体", DEFAULT_CJK);
    await expectDisplayedFont("CJK 字体", DEFAULT_CJK);
    await waitFor(() => {
      expect(loadUnifiedFonts()).toEqual({ latin: DEFAULT_LATIN, cjk: DEFAULT_CJK });
    });
  });

  it("AC-02 修改统一字体后已有报告/修复副本标记待重检且不自动重跑，检查与修复传入当前 fonts { latin, cjk }", async () => {
    const view = await renderWithDocxFile();
    expect(pageMocks.lintCalls).toHaveLength(1);
    expect(fontsOfCall(pageMocks.lintCalls[0])).toMatchObject({
      latin: DEFAULT_LATIN,
      cjk: DEFAULT_CJK,
    });

    await chooseFont("CJK 字体", CUSTOM_CJK);
    await waitFor(() => expect(screen.getByText(/待重检/)).toBeInTheDocument());
    expect(screen.getByText(/规则已更改/)).toBeInTheDocument();
    expect(pageMocks.lintCalls).toHaveLength(1);
    expect(screen.getByText(/显示 \d+\/\d+ 个问题/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /自动修复/ }));
    await waitFor(() => expect(pageMocks.fixCalls.length).toBeGreaterThan(0), { timeout: 20000 });
    expect(fontsOfCall(pageMocks.fixCalls[0])).toMatchObject({
      latin: DEFAULT_LATIN,
      cjk: CUSTOM_CJK,
    });
    await screen.findByText("确认自动修复", undefined, { timeout: 20000 });
    fireEvent.click(screen.getByRole("button", { name: "生成修复副本" }));
    await waitFor(() => expect(screen.getByText("修复副本")).toBeInTheDocument(), { timeout: 20000 });
    await waitFor(() => expect(pageMocks.lintCalls.length).toBeGreaterThanOrEqual(2), { timeout: 20000 });
    expect(fontsOfCall(pageMocks.lintCalls.at(-1))).toMatchObject({
      latin: DEFAULT_LATIN,
      cjk: CUSTOM_CJK,
    });

    await waitFor(() => expect(screen.queryByText(/待重检/)).not.toBeInTheDocument(), { timeout: 20000 });
    const lintCallsBefore = pageMocks.lintCalls.length;
    await chooseFont("西文字体", CUSTOM_LATIN);
    await waitFor(() => expect(screen.getByText(/待重检/)).toBeInTheDocument());
    expect(screen.getByText("修复副本")).toBeInTheDocument();
    expect(pageMocks.lintCalls).toHaveLength(lintCallsBefore);

    fireEvent.click(screen.getByRole("button", { name: "按新规则重检" }));
    await waitFor(() => expect(pageMocks.lintCalls.length).toBeGreaterThan(lintCallsBefore), { timeout: 20000 });
    expect(fontsOfCall(pageMocks.lintCalls.at(-1))).toMatchObject({
      latin: CUSTOM_LATIN,
      cjk: CUSTOM_CJK,
    });
    view.unmount();
  });

  it("AC-02 向字体输入框输入查询词后只显示匹配项，清空查询后恢复全部选项", async () => {
    render(<DocLintPage />);
    await expectDisplayedFont("西文字体", DEFAULT_LATIN);
    await expectDisplayedFont("CJK 字体", DEFAULT_CJK);

    const latin = await findFontControl("西文字体");
    expect(latin).toBeInstanceOf(HTMLInputElement);
    await userEvent.click(latin);
    await waitFor(() =>
      expect(screen.queryAllByRole("option", { name: optionPattern("Arial") }).length).toBeGreaterThan(0),
    );

    const latinInput = latin as HTMLInputElement;
    await userEvent.clear(latinInput);
    await userEvent.type(latinInput, "思源");
    await waitFor(() =>
      expect(screen.queryAllByRole("option", { name: optionPattern(CUSTOM_CJK) }).length).toBeGreaterThan(0),
    );
    expect(screen.queryByRole("option", { name: optionPattern("Arial") })).toBeNull();
    expect(screen.queryByRole("option", { name: optionPattern("微软雅黑") })).toBeNull();

    await userEvent.clear(latinInput);
    await waitFor(() =>
      expect(screen.queryAllByRole("option", { name: optionPattern("Arial") }).length).toBeGreaterThan(0),
    );
    expect(screen.queryAllByRole("option", { name: optionPattern("微软雅黑") }).length).toBeGreaterThan(0);
    await closePopover();

    const cjk = await findFontControl("CJK 字体");
    expect(cjk).toBeInstanceOf(HTMLInputElement);
    await userEvent.click(cjk);
    await waitFor(() =>
      expect(screen.queryAllByRole("option", { name: optionPattern(CUSTOM_CJK_2) }).length).toBeGreaterThan(0),
    );
    const cjkInput = cjk as HTMLInputElement;
    await userEvent.clear(cjkInput);
    await userEvent.type(cjkInput, "Yu");
    await waitFor(() =>
      expect(screen.queryAllByRole("option", { name: optionPattern(CUSTOM_CJK_2) }).length).toBeGreaterThan(0),
    );
    expect(screen.queryByRole("option", { name: optionPattern("Arial") })).toBeNull();
    expect(screen.queryByRole("option", { name: optionPattern("微软雅黑") })).toBeNull();

    await userEvent.clear(cjkInput);
    await waitFor(() =>
      expect(screen.queryAllByRole("option", { name: optionPattern("Arial") }).length).toBeGreaterThan(0),
    );
  });

  it("AC-02 非 Tauri 运行时不调用系统字体枚举，仍显示默认值与已保存的当前值且可选择", async () => {
    pageMocks.isTauri = false;
    saveUnifiedFonts({ latin: "自定义西文字体", cjk: "自定义CJK字体" });
    render(<DocLintPage />);
    await expectDisplayedFont("西文字体", "自定义西文字体");
    await expectDisplayedFont("CJK 字体", "自定义CJK字体");
    expect(pageMocks.listSystemFonts).not.toHaveBeenCalled();

    await openFontList("西文字体");
    await waitFor(() =>
      expect(screen.queryAllByRole("option", { name: optionPattern("自定义西文字体") }).length).toBeGreaterThan(0),
    );
    expect(screen.queryAllByRole("option", { name: optionPattern(DEFAULT_LATIN) }).length).toBeGreaterThan(0);
    await closePopover();

    await openFontList("CJK 字体");
    await waitFor(() =>
      expect(screen.queryAllByRole("option", { name: optionPattern("自定义CJK字体") }).length).toBeGreaterThan(0),
    );
    expect(screen.queryAllByRole("option", { name: optionPattern(DEFAULT_CJK) }).length).toBeGreaterThan(0);
  });

  it("AC-02 系统字体枚举被拒绝时页面不崩溃，仍显示默认值与当前值且可选择", async () => {
    saveUnifiedFonts({ latin: "自定义西文字体", cjk: "自定义CJK字体" });
    pageMocks.listSystemFonts.mockRejectedValueOnce(new Error("font enumeration failed"));
    render(<DocLintPage />);
    await waitFor(() => expect(pageMocks.listSystemFonts).toHaveBeenCalled());
    await expectDisplayedFont("西文字体", "自定义西文字体");
    await expectDisplayedFont("CJK 字体", "自定义CJK字体");

    await openFontList("西文字体");
    await waitFor(() =>
      expect(screen.queryAllByRole("option", { name: optionPattern(DEFAULT_LATIN) }).length).toBeGreaterThan(0),
    );
    expect(screen.queryAllByRole("option", { name: optionPattern("自定义西文字体") }).length).toBeGreaterThan(0);
    await closePopover();
    await chooseFont("西文字体", DEFAULT_LATIN);
    await expectDisplayedFont("西文字体", DEFAULT_LATIN);
  });

  it("AC-02 系统字体枚举同步抛错时页面不崩溃，仍显示默认值与当前值", async () => {
    saveUnifiedFonts({ latin: "自定义西文字体", cjk: "自定义CJK字体" });
    pageMocks.listSystemFonts.mockImplementationOnce(() => {
      throw new Error("font enumeration threw synchronously");
    });
    render(<DocLintPage />);
    await expectDisplayedFont("西文字体", "自定义西文字体");
    await expectDisplayedFont("CJK 字体", "自定义CJK字体");

    await openFontList("CJK 字体");
    await waitFor(() =>
      expect(screen.queryAllByRole("option", { name: optionPattern(DEFAULT_CJK) }).length).toBeGreaterThan(0),
    );
    expect(screen.queryAllByRole("option", { name: optionPattern("自定义CJK字体") }).length).toBeGreaterThan(0);
  });
});

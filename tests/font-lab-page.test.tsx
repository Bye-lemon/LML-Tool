import { formControl } from "./helpers/form-control";
import userEvent from "@testing-library/user-event";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FontInfo, WorkerRequest } from "../src/lib/font-lab/types";

const mocks = vi.hoisted(() => ({ list: vi.fn(), read: vi.fn(), request: vi.fn(), dispose: vi.fn() }));
vi.mock("@/lib/tauri-commands", () => ({ listSystemFonts: mocks.list }));
vi.mock("@/lib/tools", () => ({ isTauriRuntime: () => true }));
vi.mock("@/lib/font-lab/io", () => ({
  readFontPath: mocks.read,
  pickFontFile: vi.fn(),
  saveFontArtifact: vi.fn(),
  svgToPng: vi.fn(),
}));
vi.mock("@/lib/font-lab/client", () => ({
  FontLabClient: class {
    request = mocks.request;
    dispose = mocks.dispose;
  },
}));
vi.mock("@/components/font-lab/FontPreview", () => ({
  FontPreview: ({ label }: { label: string }) => <div>{label}</div>,
}));
import FontLabPage from "../src/pages/FontLabPage";

function fontInfo(name: string): FontInfo {
  return {
    fileName: name,
    fileSize: 2048,
    format: "TTC",
    faceIndex: 0,
    faces: ["Regular", "Bold"],
    family: name,
    subfamily: "Regular",
    postscriptName: name,
    version: "1.0",
    unitsPerEm: 1000,
    characterCount: 100,
    glyphCount: 120,
    coverage: [],
    metrics: { hhea: { ascent: 800, descent: -200, lineGap: 0 }, typo: null, win: null },
    useTypoMetrics: false,
    capHeight: null,
    xHeight: null,
    bbox: { minX: 0, minY: -200, maxX: 1000, maxY: 800 },
    axes: [],
  };
}
beforeEach(() => {
  mocks.list.mockResolvedValue([
    { name: "微软雅黑", path: "C:\\Windows\\Fonts\\msyh.ttc", fileSize: 2048, scope: "system" },
    { name: "Arial", path: "C:\\Windows\\Fonts\\arial.ttf", fileSize: 1024, scope: "system" },
    { name: "User font", path: "C:\\Users\\user\\fonts\\custom.otf", fileSize: 1024, scope: "user" },
  ]);
  mocks.read.mockImplementation(async (path: string) => ({
    buffer: new ArrayBuffer(4),
    name: path.split("\\").at(-1),
  }));
  mocks.request.mockImplementation(async (request: WorkerRequest) => {
    if (request.type === "load") return fontInfo(request.name);
    if (request.type === "select") return { ...fontInfo("msyh.ttc"), subfamily: "Bold", faceIndex: 1 };
    const row = {
      runs: [],
      latinShift: 0,
      width: 640,
      height: 140,
      originX: 24,
      firstBaseline: 60,
      lineStep: 60,
      lineCount: 1,
      inkOverlap: false,
    };
    return { baseline: row, adjusted: row, warnings: [], suggestedScale: 1, references: { cjk: null, latin: null } };
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("font lab system font workflow", () => {
  it("lists installed fonts, filters by name, loads the selected file, and selects collection faces", async () => {
    render(<FontLabPage />);
    await waitFor(() => expect(formControl(screen.getByRole("combobox", { name: "CJK 系统字体" }))).toBeEnabled());
    fireEvent.change(screen.getByRole("textbox", { name: "搜索CJK 系统字体" }), { target: { value: "微软雅黑" } });
    const picker = formControl(screen.getByRole("combobox", { name: "CJK 系统字体" }));
    expect(picker.querySelectorAll("option")).toHaveLength(2);
    fireEvent.change(picker, { target: { value: "C:\\Windows\\Fonts\\msyh.ttc" } });
    await screen.findByText("Regular · msyh.ttc");
    fireEvent.click(screen.getByText("字体度量、覆盖范围与可变轴"));
    const fontRegion = screen.getByRole("region", { name: "CJK 字体度量，可横向滚动" });
    expect(fontRegion).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("table", { name: "CJK 字体度量" }).parentElement).toBe(fontRegion);
    expect(mocks.read).toHaveBeenCalledWith("C:\\Windows\\Fonts\\msyh.ttc");
    expect(picker).toHaveValue("C:\\Windows\\Fonts\\msyh.ttc");
    fireEvent.change(formControl(screen.getByRole("combobox", { name: "CJK 字体集合字面" })), {
      target: { value: "1" },
    });
    await waitFor(() => expect(mocks.request).toHaveBeenCalledWith({ type: "select", slot: "cjk", index: 1 }));
    fireEvent.change(formControl(screen.getByRole("combobox", { name: "西文系统字体" })), {
      target: { value: "C:\\Windows\\Fonts\\arial.ttf" },
    });
    await userEvent.click(screen.getByRole("tab", { name: "排版与导出" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Pillow / OpenCV 脚本" })).toBeEnabled());
  });
  it("shows a recoverable registry error and allows refresh", async () => {
    mocks.list.mockRejectedValueOnce(new Error("registry denied"));
    render(<FontLabPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("registry denied");
    fireEvent.click(screen.getByRole("button", { name: /刷新系统字体/ }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    await waitFor(() => expect(formControl(screen.getByRole("combobox", { name: "西文系统字体" }))).toBeEnabled());
  });
  it("preserves the working font when another installed file cannot be read", async () => {
    render(<FontLabPage />);
    const picker = formControl(screen.getByRole("combobox", { name: "CJK 系统字体" }));
    await waitFor(() => expect(picker).toBeEnabled());
    fireEvent.change(picker, { target: { value: "C:\\Windows\\Fonts\\msyh.ttc" } });
    await waitFor(() => expect(picker).toHaveValue("C:\\Windows\\Fonts\\msyh.ttc"));
    mocks.read.mockRejectedValueOnce(new Error("file is missing"));
    fireEvent.change(picker, { target: { value: "C:\\Windows\\Fonts\\arial.ttf" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("file is missing");
    expect(picker).toHaveValue("C:\\Windows\\Fonts\\msyh.ttc");
  });
  it("announces system-font processing until the selected font is ready", async () => {
    let finish!: (font: { buffer: ArrayBuffer; name: string }) => void;
    mocks.read.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    render(<FontLabPage />);
    const picker = formControl(screen.getByRole("combobox", { name: "CJK 系统字体" }));
    await waitFor(() => expect(picker).toBeEnabled());
    fireEvent.change(picker, { target: { value: "C:\\Windows\\Fonts\\msyh.ttc" } });
    expect(screen.getByRole("status")).toHaveTextContent("正在读取字体并更新排版");
    await act(async () => finish({ buffer: new ArrayBuffer(4), name: "msyh.ttc" }));
    await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
  });
  it("exposes long segment metrics as a keyboard-scrollable named table", async () => {
    const runs = Array.from({ length: 30 }, (_, index) => ({
      text: `分段${index + 1}`,
      slot: index % 2 ? ("latin" as const) : ("cjk" as const),
      fallback: false,
      missing: [],
      line: 0,
      glyphs: [],
      advance: 20,
      bounds: null,
      x: index * 20,
      baseline: 60,
      size: 24,
      scale: 1,
      ascent: 20,
      descent: 5,
    }));
    const row = {
      runs,
      latinShift: 0,
      width: 640,
      height: 140,
      originX: 24,
      firstBaseline: 60,
      lineStep: 60,
      lineCount: 1,
      inkOverlap: false,
    };
    mocks.request.mockImplementation(async (request: WorkerRequest) => {
      if (request.type === "load") return fontInfo(request.name);
      if (request.type === "select") return { ...fontInfo("msyh.ttc"), subfamily: "Bold", faceIndex: 1 };
      return { baseline: row, adjusted: row, warnings: [], suggestedScale: 1, references: { cjk: null, latin: null } };
    });

    render(<FontLabPage />);
    const cjk = formControl(screen.getByRole("combobox", { name: "CJK 系统字体" }));
    const latin = formControl(screen.getByRole("combobox", { name: "西文系统字体" }));
    await waitFor(() => expect(cjk).toBeEnabled());
    fireEvent.change(cjk, { target: { value: "C:\\Windows\\Fonts\\msyh.ttc" } });
    await screen.findByText("Regular · msyh.ttc");
    fireEvent.change(latin, { target: { value: "C:\\Windows\\Fonts\\arial.ttf" } });
    await screen.findByText("Regular · arial.ttf");
    await userEvent.click(screen.getByRole("tab", { name: "排版与导出" }));
    await screen.findByText("分段度量 · 30 段");
    fireEvent.click(screen.getByText("分段度量 · 30 段"));

    const metricsRegion = screen.getByRole("region", { name: "字体分段度量表，可键盘滚动" });
    expect(metricsRegion).toHaveAttribute("tabindex", "0");
    expect(metricsRegion).toHaveClass("focus-windows");
    const metricsTable = within(metricsRegion).getByRole("table", { name: "字体排版分段度量" });
    const headers = within(metricsTable).getAllByRole("columnheader");
    expect(headers).toHaveLength(5);
    expect(headers.every((header) => header.getAttribute("scope") === "col")).toBe(true);
    expect(within(metricsTable).getAllByRole("row")).toHaveLength(31);
    metricsRegion.focus();
    expect(metricsRegion).toHaveFocus();
  });
});

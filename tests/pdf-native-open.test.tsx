function binary(text: string): ArrayBuffer {
  return new TextEncoder().encode(text).buffer;
}
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import PdfViewerPage from "@/pages/PdfViewerPage";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  alert: vi.fn(),
  getDocument: vi.fn(),
  open: vi.fn(),
  runtime: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: native.open }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke }));
vi.mock("@/lib/tools", () => ({ isTauriRuntime: native.runtime }));
vi.mock("@/lib/pdfjs", () => ({
  loadPdfJs: async () => ({ getDocument: native.getDocument }),
  MAX_PDF_INPUT_BYTES: 64 * 1024 * 1024,
  MAX_PDF_INDEXED_PAGES: 1000,
  MAX_PDF_INDEXED_ANNOTATIONS: 20_000,
  MAX_PDF_ANNOTATION_TEXT_CHARS: 8_192,
  validatePdfInputSize: (size: number) => {
    if (!Number.isFinite(size) || size < 0 || size > 64 * 1024 * 1024) throw new Error("PDF 文件不能超过 64 MiB");
  },
}));
vi.mock("@/components/layout/ConfirmProvider", () => ({ useModals: () => ({ showAlert: native.alert }) }));
vi.mock("@/components/layout/PageShell", () => ({
  PageShell: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/layout/ToolPageHead", () => ({ ToolPageHead: () => <h1>PDF</h1> }));
vi.mock("@/components/ui/scroll-area", () => ({
  ScrollArea: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

beforeEach(() => {
  native.runtime.mockReset().mockReturnValue(true);
  native.invoke.mockReset();
  native.open.mockReset().mockResolvedValue(null);
  native.getDocument.mockReset();
  native.alert.mockReset().mockResolvedValue(undefined);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});

it("imports a browser file through the shared picker without native IPC", async () => {
  native.runtime.mockReturnValue(false);
  const task = {
    destroy: vi.fn().mockResolvedValue(undefined),
    promise: Promise.resolve({
      numPages: 1,
      getPage: async () => ({
        getAnnotations: async () => [],
        getViewport: () => ({ width: 100, height: 100, scale: 1 }),
      }),
    }),
  };
  native.getDocument.mockReturnValue(task);
  const file = Object.assign(new File(["pdf"], "browser.pdf", { type: "application/pdf" }), {
    arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
  });
  const view = render(<PdfViewerPage />);
  const input = screen.getByLabelText("选择 PDF", { selector: "input" }) as HTMLInputElement;
  const pick = vi.spyOn(input, "click");
  fireEvent.click(screen.getByRole("button", { name: "选择 PDF" }));
  expect(pick).toHaveBeenCalledOnce();
  fireEvent.change(input, { target: { files: [file] } });
  expect(await screen.findByText("1 / 1")).toBeInTheDocument();
  const pageRegion = screen.getByRole("region", { name: "PDF 页面滚动区域" });
  expect(pageRegion).toHaveAttribute("tabindex", "0");
  expect(pageRegion).toHaveClass("focus-windows");
  expect(native.getDocument).toHaveBeenCalledWith({ data: new Uint8Array([1, 2, 3]) });
  expect(native.invoke).not.toHaveBeenCalled();
  expect(native.alert).not.toHaveBeenCalled();
  view.unmount();
  expect(task.destroy).toHaveBeenCalledOnce();
});

it("keeps focus in the PDF pager at the first and last document pages", async () => {
  native.runtime.mockReturnValue(false);
  native.getDocument.mockReturnValue({
    destroy: vi.fn().mockResolvedValue(undefined),
    promise: Promise.resolve({
      numPages: 2,
      getPage: async () => ({
        getAnnotations: async () => [],
        getViewport: () => ({ width: 100, height: 100, scale: 1 }),
      }),
    }),
  });
  render(<PdfViewerPage />);
  const file = Object.assign(new File(["pdf"], "two-pages.pdf", { type: "application/pdf" }), {
    arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
  });
  fireEvent.change(screen.getByLabelText("选择 PDF", { selector: "input" }), { target: { files: [file] } });
  await screen.findByText("1 / 2");
  const next = screen.getByRole("button", { name: "下一页" });
  next.focus();
  fireEvent.click(next);
  expect(screen.getByText("2 / 2")).toBeInTheDocument();
  const previous = screen.getByRole("button", { name: "上一页" });
  await waitFor(() => expect(previous).toHaveFocus());
  fireEvent.click(previous);
  await waitFor(() => expect(next).toHaveFocus());
  expect(native.invoke).not.toHaveBeenCalled();
});

it("rejects an oversized browser file before reading it into memory", async () => {
  native.runtime.mockReturnValue(false);
  const file = Object.assign(new File(["pdf"], "oversized.pdf", { type: "application/pdf" }), {
    arrayBuffer: vi.fn(),
  });
  Object.defineProperty(file, "size", { value: 64 * 1024 * 1024 + 1 });
  render(<PdfViewerPage />);
  const input = screen.getByLabelText("选择 PDF", { selector: "input" }) as HTMLInputElement;
  fireEvent.change(input, { target: { files: [file] } });
  await waitFor(() => expect(native.alert).toHaveBeenCalledWith("拖拽加载失败", expect.stringContaining("64 MiB")));
  expect(file.arrayBuffer).not.toHaveBeenCalled();
  expect(native.getDocument).not.toHaveBeenCalled();
});

it("stops indexing before copying annotations beyond the document limit", async () => {
  const getAnnotations = vi
    .fn()
    .mockResolvedValue(
      Array.from({ length: 20_001 }, (_, index) => ({ id: String(index), subtype: "Text", contents: "note" })),
    );
  const getPage = vi.fn().mockResolvedValue({
    getAnnotations,
    getViewport: () => ({ width: 100, height: 100, scale: 1 }),
  });
  native.getDocument.mockReturnValue({
    destroy: vi.fn().mockResolvedValue(undefined),
    promise: Promise.resolve({
      numPages: 1,
      getPage,
    }),
  });
  native.invoke.mockImplementation(async (command: string) => {
    if (command === "consume_startup_pdf") return "C:\\files\\many-annotations.pdf";
    if (command === "read_pdf_binary") return binary("bounded input");
    return undefined;
  });
  render(<PdfViewerPage />);
  await waitFor(() => expect(getAnnotations).toHaveBeenCalledOnce());
  expect(await screen.findByRole("alert")).toHaveTextContent("注释数量超过 20000 条");
  expect(screen.queryByText("note")).not.toBeInTheDocument();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("reads PDF.js annotation string objects and preserves legacy annotation text", async () => {
  const annotations = [
    { id: "current", subtype: "Text", contentsObj: { str: "Current PDF.js body", dir: "ltr" }, contents: "Stale body" },
    { id: "legacy", subtype: "Text", contents: "Legacy PDF body" },
    {
      id: "title",
      subtype: "Text",
      contentsObj: { str: "", dir: "ltr" },
      titleObj: { str: "Current PDF.js author", dir: "ltr" },
    },
    { id: "legacy-title", subtype: "Text", title: "Legacy PDF author" },
  ];
  native.getDocument.mockReturnValue({
    destroy: vi.fn().mockResolvedValue(undefined),
    promise: Promise.resolve({
      numPages: 1,
      getPage: vi.fn().mockResolvedValue({
        getAnnotations: async () => annotations,
        getViewport: () => ({ width: 100, height: 100, scale: 1 }),
      }),
    }),
  });
  native.invoke.mockImplementation(async (command: string) => {
    if (command === "consume_startup_pdf") return "C:\\files\\annotations.pdf";
    if (command === "read_pdf_binary") return binary("annotations");
    return undefined;
  });
  render(<PdfViewerPage />);
  for (const text of ["Current PDF.js body", "Legacy PDF body", "Current PDF.js author", "Legacy PDF author"])
    expect(await screen.findByText(text)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Current PDF\.js body/ }));
  expect(screen.getByRole("region", { name: "PDF 注释内容滚动区域" })).toHaveAttribute("tabindex", "0");
  expect(screen.getByRole("region", { name: "PDF 注释属性滚动区域" })).toHaveAttribute("tabindex", "0");
  expect(screen.queryByText("Stale body")).not.toBeInTheDocument();
  expect(native.alert).not.toHaveBeenCalled();
});

it("keeps the newest Explorer-opened PDF when an earlier disk read finishes late", async () => {
  let finishEarlier!: (value: ArrayBuffer) => void;
  const earlier = new Promise<ArrayBuffer>((resolve) => {
    finishEarlier = resolve;
  });
  const paths = ["C:\\files\\earlier.pdf", "C:\\files\\latest.pdf"];
  const latest = {
    numPages: 2,
    getPage: vi.fn().mockResolvedValue({
      getAnnotations: async () => [],
      getViewport: () => ({ width: 100, height: 100, scale: 1 }),
    }),
  };
  const latestTask = { promise: Promise.resolve(latest), destroy: vi.fn().mockResolvedValue(undefined) };
  native.getDocument.mockReturnValue(latestTask);
  native.invoke.mockImplementation(async (command: string, args?: { path: string }) => {
    if (command === "consume_startup_pdf") return paths.shift() ?? null;
    if (command === "read_pdf_binary") return args?.path.endsWith("earlier.pdf") ? earlier : binary("latest");
    return undefined;
  });
  const view = render(<PdfViewerPage />);
  await waitFor(() =>
    expect(native.invoke).toHaveBeenCalledWith("read_pdf_binary", { path: "C:\\files\\earlier.pdf" }, undefined),
  );
  act(() => window.dispatchEvent(new Event("lml-open-pdf-pending")));
  await screen.findByText("1 / 2");
  await act(async () => finishEarlier(binary("earlier")));
  expect(native.getDocument).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "在文件夹中显示" }));
  expect(native.invoke).toHaveBeenLastCalledWith("reveal_in_explorer", { path: "C:\\files\\latest.pdf" }, undefined);
  expect(native.alert).not.toHaveBeenCalled();
  view.unmount();
  expect(latestTask.destroy).toHaveBeenCalledOnce();
});

it.each([
  { scale: 1, rotation: 0, converted: [10, 750, 30, 720] },
  { scale: 1.2, rotation: 0, converted: [12, 900, 36, 864] },
  { scale: 2, rotation: 0, converted: [20, 1500, 60, 1440] },
  { scale: 1.2, rotation: 90, converted: [60, 12, 96, 36] },
  { scale: 1.2, rotation: 180, converted: [708, 60, 684, 96] },
  { scale: 1.2, rotation: 270, converted: [900, 708, 864, 684] },
])(
  "maps annotation rectangles to viewport coordinates at $scale / rotation $rotation",
  async ({ scale, rotation, converted }) => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as CanvasRenderingContext2D);
    const rect = [10, 50, 30, 80];
    const convert = vi.fn((x: number, y: number) => {
      switch (rotation) {
        case 90:
          return [y * scale, x * scale];
        case 180:
          return [(600 - x) * scale, y * scale];
        case 270:
          return [(800 - y) * scale, (600 - x) * scale];
        default:
          return [x * scale, (800 - y) * scale];
      }
    });
    const page = {
      getAnnotations: async () => [{ id: "highlight", subtype: "Highlight", contents: "Coordinate annotation", rect }],
      getViewport: () => ({
        width: 600 * scale,
        height: 800 * scale,
        scale,
        convertToViewportPoint: convert,
      }),
      render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
    };
    native.getDocument.mockReturnValue({
      destroy: vi.fn().mockResolvedValue(undefined),
      promise: Promise.resolve({ numPages: 1, getPage: async () => page }),
    });
    native.invoke.mockImplementation(async (command: string) =>
      command === "consume_startup_pdf" ? "C:\\mock.pdf" : command === "read_pdf_binary" ? binary("mock") : undefined,
    );
    const view = render(<PdfViewerPage />);
    await waitFor(() => expect(convert).toHaveBeenCalledWith(rect[0], rect[1]));
    const highlight = view.container.querySelector<HTMLElement>(".box-border");
    expect(highlight).toHaveStyle({
      left: `${Math.min(converted[0], converted[2])}px`,
      top: `${Math.min(converted[1], converted[3])}px`,
      width: `${Math.abs(converted[2] - converted[0])}px`,
      height: `${Math.abs(converted[3] - converted[1])}px`,
    });
    expect(native.alert).not.toHaveBeenCalled();
  },
);

it("reports unreadable PDFs without constructing a document", async () => {
  native.invoke.mockImplementation(async (command: string) => {
    if (command === "consume_startup_pdf") return "C:\\mock.pdf";
    if (command === "read_pdf_binary") throw new Error("mock read denied");
  });
  render(<PdfViewerPage />);
  await waitFor(() =>
    expect(native.alert).toHaveBeenCalledWith("打开 PDF 失败", expect.stringContaining("mock read denied")),
  );
  expect(native.getDocument).not.toHaveBeenCalled();
});

it("cancelling the authorized PDF picker neither reads a file nor opens a second picker", async () => {
  native.invoke.mockResolvedValue(null);
  render(<PdfViewerPage />);
  fireEvent.click(screen.getByRole("button", { name: "选择 PDF" }));
  await waitFor(() => expect(native.invoke).toHaveBeenCalledWith("pick_pdf_file", undefined, undefined));
  expect(native.open).not.toHaveBeenCalled();
  expect(native.invoke.mock.calls.some(([command]) => command === "read_pdf_binary")).toBe(false);
});

it("reports native PDF picker errors without falling back to an ungranted path", async () => {
  native.invoke.mockImplementation(async (command: string) => {
    if (command === "pick_pdf_file") throw new Error("mock picker unavailable");
    return null;
  });
  render(<PdfViewerPage />);
  fireEvent.click(screen.getByRole("button", { name: "选择 PDF" }));
  await waitFor(() =>
    expect(native.alert).toHaveBeenCalledWith("选择文件失败", expect.stringContaining("mock picker unavailable")),
  );
  expect(native.open).not.toHaveBeenCalled();
  expect(native.getDocument).not.toHaveBeenCalled();
});

it("reads only after the native picker has granted the selected PDF", async () => {
  let granted = false;
  native.invoke.mockImplementation(async (command: string) => {
    if (command === "pick_pdf_file") {
      granted = true;
      return "C:\\picked.pdf";
    }
    if (command === "sync_pdf_read_allowlist") {
      if (!granted) throw new Error("not granted");
      return;
    }
    if (command === "read_pdf_binary") {
      if (!granted) throw new Error("not granted");
      return binary("pdf");
    }
    return null;
  });
  native.getDocument.mockReturnValue({
    destroy: vi.fn().mockResolvedValue(undefined),
    promise: Promise.resolve({
      numPages: 1,
      getPage: async () => ({
        getAnnotations: async () => [],
        getViewport: () => ({ width: 100, height: 100, scale: 1 }),
      }),
    }),
  });
  render(<PdfViewerPage />);
  fireEvent.click(screen.getByRole("button", { name: "选择 PDF" }));
  await waitFor(() => expect(native.getDocument).toHaveBeenCalledOnce());
  expect(native.open).not.toHaveBeenCalled();
  expect(native.alert).not.toHaveBeenCalled();
});

it("shows the first page while annotations are pending and cancels indexing when closed", async () => {
  let finish!: (annotations: unknown[]) => void;
  const pending = new Promise<unknown[]>((resolve) => {
    finish = resolve;
  });
  const getAnnotations = vi.fn().mockReturnValue(pending);
  const getPage = vi
    .fn()
    .mockResolvedValue({ getAnnotations, getViewport: () => ({ width: 100, height: 100, scale: 1 }) });
  const doc = { numPages: 10, getPage };
  const task = { promise: Promise.resolve(doc), destroy: vi.fn().mockResolvedValue(undefined) };
  native.getDocument.mockReturnValue(task);
  native.invoke.mockImplementation(async (command: string) =>
    command === "consume_startup_pdf" ? "C:\\mock.pdf" : command === "read_pdf_binary" ? binary("mock") : undefined,
  );
  render(<PdfViewerPage />);
  expect(await screen.findByText("1 / 10")).toBeInTheDocument();
  expect(screen.getByText("正在索引注释：0 / 10 页")).toBeInTheDocument();
  await waitFor(() => expect(getAnnotations).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("button", { name: "关闭文件" }));
  await act(async () => finish([{ id: "late", subtype: "Text", contents: "Late annotation" }]));
  expect(screen.queryByText("Late annotation")).not.toBeInTheDocument();
  expect(getPage.mock.calls.every(([page]) => page === 1)).toBe(true);
  expect(task.destroy).toHaveBeenCalledOnce();
});

it("retains the PDF and scanned annotations if indexing a later page fails", async () => {
  const getPage = vi.fn().mockImplementation(async (page: number) => ({
    getViewport: () => ({ width: 100, height: 100, scale: 1 }),
    getAnnotations: async () => {
      if (page === 2) throw new Error("mock annotation corrupt");
      return [{ id: "first", subtype: "Text", contents: "Kept annotation" }];
    },
  }));
  native.getDocument.mockReturnValue({
    destroy: vi.fn().mockResolvedValue(undefined),
    promise: Promise.resolve({ numPages: 3, getPage }),
  });
  native.invoke.mockImplementation(async (command: string) =>
    command === "consume_startup_pdf" ? "C:\\mock.pdf" : command === "read_pdf_binary" ? binary("mock") : undefined,
  );
  render(<PdfViewerPage />);
  expect(await screen.findByText(/注释索引失败.*1\/3.*mock annotation corrupt/)).toBeInTheDocument();
  expect(screen.getByText("Kept annotation")).toBeInTheDocument();
  expect(screen.getByText("1 / 3")).toBeInTheDocument();
});

it("destroys a failed PDF loading task instead of retaining its worker", async () => {
  const destroy = vi.fn().mockResolvedValue(undefined);
  native.getDocument.mockImplementation(() => ({ promise: Promise.reject(new Error("mock malformed PDF")), destroy }));
  native.invoke.mockImplementation(async (command: string) =>
    command === "consume_startup_pdf" ? "C:\\mock.pdf" : command === "read_pdf_binary" ? binary("mock") : undefined,
  );
  render(<PdfViewerPage />);
  await waitFor(() =>
    expect(native.alert).toHaveBeenCalledWith("加载失败", expect.stringContaining("mock malformed PDF")),
  );
  await waitFor(() => expect(destroy).toHaveBeenCalledOnce());
});

it("destroys the previous worker after the next PDF is opened", async () => {
  let finishCleanup!: () => void;
  const cleanup = new Promise<void>((resolve) => {
    finishCleanup = resolve;
  });
  const getPage = async () => ({
    getAnnotations: async () => [],
    getViewport: () => ({ width: 100, height: 100, scale: 1 }),
  });
  const first = { promise: Promise.resolve({ numPages: 1, getPage }), destroy: vi.fn(() => cleanup) };
  const next = { promise: Promise.resolve({ numPages: 2, getPage }), destroy: vi.fn().mockResolvedValue(undefined) };
  native.getDocument.mockReturnValueOnce(first).mockReturnValueOnce(next);
  const paths = ["C:\\first.pdf", "C:\\next.pdf"];
  native.invoke.mockImplementation(async (command: string) => {
    if (command === "consume_startup_pdf") return paths.shift() ?? null;
    if (command === "read_pdf_binary") return binary("pdf");
    return undefined;
  });
  const view = render(<PdfViewerPage />);
  expect(await screen.findByText("1 / 1")).toBeInTheDocument();
  act(() => window.dispatchEvent(new Event("lml-open-pdf-pending")));
  await waitFor(() => expect(first.destroy).toHaveBeenCalledOnce());
  expect(native.getDocument).toHaveBeenCalledTimes(2);
  await act(async () => finishCleanup());
  expect(await screen.findByText("1 / 2")).toBeInTheDocument();
  view.unmount();
  expect(first.destroy).toHaveBeenCalledOnce();
  expect(next.destroy).toHaveBeenCalledOnce();
  expect(native.alert).not.toHaveBeenCalled();
});

it("jumps to a typed page and reports invalid page input", async () => {
  native.runtime.mockReturnValue(false);
  native.getDocument.mockReturnValue({
    destroy: vi.fn().mockResolvedValue(undefined),
    promise: Promise.resolve({
      numPages: 3,
      getPage: async () => ({
        getAnnotations: async () => [],
        getViewport: () => ({ width: 100, height: 100, scale: 1 }),
      }),
    }),
  });
  const file = Object.assign(new File(["pdf"], "three-pages.pdf", { type: "application/pdf" }), {
    arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
  });
  render(<PdfViewerPage />);
  fireEvent.change(screen.getByLabelText("选择 PDF", { selector: "input" }), { target: { files: [file] } });
  await screen.findByText("1 / 3");
  const input = screen.getByRole("textbox", { name: "页码" });
  const form = input.closest("form")!;
  fireEvent.change(input, { target: { value: "2" } });
  fireEvent.click(screen.getByRole("button", { name: "跳转" }));
  expect(await screen.findByText("2 / 3")).toBeInTheDocument();
  fireEvent.change(input, { target: { value: "9" } });
  fireEvent.submit(form);
  expect(await screen.findByRole("alert")).toHaveTextContent("请输入 1–3 之间的页码");
  expect(screen.getByText("2 / 3")).toBeInTheDocument();
  fireEvent.change(input, { target: { value: "abc" } });
  fireEvent.submit(form);
  expect(await screen.findByRole("alert")).toHaveTextContent("请输入 1–3 之间的页码");
  expect(screen.getByText("2 / 3")).toBeInTheDocument();
  expect(native.invoke).not.toHaveBeenCalled();
});

it("turns pages with PageUp and PageDown from the focused viewer", async () => {
  native.runtime.mockReturnValue(false);
  native.getDocument.mockReturnValue({
    destroy: vi.fn().mockResolvedValue(undefined),
    promise: Promise.resolve({
      numPages: 3,
      getPage: async () => ({
        getAnnotations: async () => [],
        getViewport: () => ({ width: 100, height: 100, scale: 1 }),
      }),
    }),
  });
  const file = Object.assign(new File(["pdf"], "three-pages.pdf", { type: "application/pdf" }), {
    arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
  });
  render(<PdfViewerPage />);
  fireEvent.change(screen.getByLabelText("选择 PDF", { selector: "input" }), { target: { files: [file] } });
  await screen.findByText("1 / 3");
  const region = screen.getByRole("region", { name: "PDF 页面滚动区域" });
  region.focus();
  fireEvent.keyDown(region, { key: "PageDown" });
  expect(await screen.findByText("2 / 3")).toBeInTheDocument();
  expect(region).toHaveFocus();
  fireEvent.keyDown(region, { key: "PageDown", ctrlKey: true });
  expect(screen.getByText("2 / 3")).toBeInTheDocument();
  fireEvent.keyDown(region, { key: "PageUp" });
  expect(await screen.findByText("1 / 3")).toBeInTheDocument();
  const input = screen.getByRole("textbox", { name: "页码" });
  input.focus();
  fireEvent.keyDown(input, { key: "PageDown" });
  expect(screen.getByText("1 / 3")).toBeInTheDocument();
});

it("keeps the current PDF visible while the next one loads, then destroys the previous worker", async () => {
  let finishNext!: (value: unknown) => void;
  const nextDocument = new Promise((resolve) => {
    finishNext = resolve;
  });
  const getPage = async () => ({
    getAnnotations: async () => [],
    getViewport: () => ({ width: 100, height: 100, scale: 1 }),
  });
  const first = { promise: Promise.resolve({ numPages: 1, getPage }), destroy: vi.fn().mockResolvedValue(undefined) };
  const next = { promise: nextDocument, destroy: vi.fn().mockResolvedValue(undefined) };
  native.getDocument.mockReturnValueOnce(first).mockReturnValueOnce(next);
  const paths = ["C:\\first.pdf", "C:\\next.pdf"];
  native.invoke.mockImplementation(async (command: string) => {
    if (command === "consume_startup_pdf") return paths.shift() ?? null;
    if (command === "read_pdf_binary") return binary("pdf");
    return undefined;
  });
  const view = render(<PdfViewerPage />);
  expect(await screen.findByText("1 / 1")).toBeInTheDocument();
  act(() => window.dispatchEvent(new Event("lml-open-pdf-pending")));
  await waitFor(() => expect(native.getDocument).toHaveBeenCalledTimes(2));
  expect(screen.getByText("1 / 1")).toBeInTheDocument();
  expect(screen.getByText("正在加载 PDF…")).toBeInTheDocument();
  expect(first.destroy).not.toHaveBeenCalled();
  await act(async () => finishNext({ numPages: 2, getPage }));
  expect(await screen.findByText("1 / 2")).toBeInTheDocument();
  await waitFor(() => expect(first.destroy).toHaveBeenCalledOnce());
  expect(native.alert).not.toHaveBeenCalled();
  view.unmount();
  expect(next.destroy).toHaveBeenCalledOnce();
  expect(first.destroy).toHaveBeenCalledOnce();
});

it("keeps the current document when a newly opened PDF fails to load", async () => {
  const getPage = async () => ({
    getAnnotations: async () => [],
    getViewport: () => ({ width: 100, height: 100, scale: 1 }),
  });
  const first = { promise: Promise.resolve({ numPages: 2, getPage }), destroy: vi.fn().mockResolvedValue(undefined) };
  const failedDestroy = vi.fn().mockResolvedValue(undefined);
  let calls = 0;
  native.getDocument.mockImplementation(() => {
    calls += 1;
    if (calls === 1) return first;
    return { promise: Promise.reject(new Error("mock broken PDF")), destroy: failedDestroy };
  });
  const paths = ["C:\\first.pdf", "C:\\broken.pdf"];
  native.invoke.mockImplementation(async (command: string) => {
    if (command === "consume_startup_pdf") return paths.shift() ?? null;
    if (command === "read_pdf_binary") return binary("pdf");
    return undefined;
  });
  const view = render(<PdfViewerPage />);
  expect(await screen.findByText("1 / 2")).toBeInTheDocument();
  act(() => window.dispatchEvent(new Event("lml-open-pdf-pending")));
  await waitFor(() =>
    expect(native.alert).toHaveBeenCalledWith("加载失败", expect.stringContaining("mock broken PDF")),
  );
  expect(screen.getByText("1 / 2")).toBeInTheDocument();
  expect(screen.getByText("first.pdf")).toBeInTheDocument();
  expect(screen.queryByText("broken.pdf")).not.toBeInTheDocument();
  await waitFor(() => expect(failedDestroy).toHaveBeenCalledOnce());
  expect(first.destroy).not.toHaveBeenCalled();
  view.unmount();
  expect(first.destroy).toHaveBeenCalledOnce();
});

it("applies only the latest open request when a superseded PDF resolves late", async () => {
  let finishSuperseded!: (value: unknown) => void;
  const supersededDocument = new Promise((resolve) => {
    finishSuperseded = resolve;
  });
  const getPage = async () => ({
    getAnnotations: async () => [],
    getViewport: () => ({ width: 100, height: 100, scale: 1 }),
  });
  const first = { promise: Promise.resolve({ numPages: 1, getPage }), destroy: vi.fn().mockResolvedValue(undefined) };
  const superseded = {
    promise: supersededDocument,
    destroy: vi.fn().mockResolvedValue(undefined),
  };
  const latest = { promise: Promise.resolve({ numPages: 3, getPage }), destroy: vi.fn().mockResolvedValue(undefined) };
  native.getDocument.mockReturnValueOnce(first).mockReturnValueOnce(superseded).mockReturnValueOnce(latest);
  const paths = ["C:\\first.pdf", "C:\\superseded.pdf", "C:\\latest.pdf"];
  native.invoke.mockImplementation(async (command: string) => {
    if (command === "consume_startup_pdf") return paths.shift() ?? null;
    if (command === "read_pdf_binary") return binary("pdf");
    return undefined;
  });
  const view = render(<PdfViewerPage />);
  expect(await screen.findByText("1 / 1")).toBeInTheDocument();
  act(() => window.dispatchEvent(new Event("lml-open-pdf-pending")));
  await waitFor(() => expect(native.getDocument).toHaveBeenCalledTimes(2));
  expect(screen.getByText("1 / 1")).toBeInTheDocument();
  act(() => window.dispatchEvent(new Event("lml-open-pdf-pending")));
  expect(await screen.findByText("1 / 3")).toBeInTheDocument();
  await waitFor(() => expect(native.getDocument).toHaveBeenCalledTimes(3));
  await waitFor(() => expect(first.destroy).toHaveBeenCalledOnce());
  await act(async () => finishSuperseded({ numPages: 2, getPage }));
  expect(screen.getByText("1 / 3")).toBeInTheDocument();
  await waitFor(() => expect(superseded.destroy).toHaveBeenCalledOnce());
  expect(native.alert).not.toHaveBeenCalled();
  view.unmount();
  expect(first.destroy).toHaveBeenCalledOnce();
  expect(latest.destroy).toHaveBeenCalledOnce();
});

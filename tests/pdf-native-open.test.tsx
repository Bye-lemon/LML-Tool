import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import PdfViewerPage from "@/pages/PdfViewerPage";

const native = vi.hoisted(() => ({ invoke: vi.fn(), alert: vi.fn(), getDocument: vi.fn(), open: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: native.open }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke }));
vi.mock("@/lib/tools", () => ({ isTauriRuntime: () => true }));
vi.mock("@/lib/pdfjs", () => ({ loadPdfJs: async () => ({ getDocument: native.getDocument }) }));
vi.mock("@/components/layout/ConfirmProvider", () => ({ useModals: () => ({ showAlert: native.alert }) }));
vi.mock("@/components/layout/PageShell", () => ({
  PageShell: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/layout/ToolPageHead", () => ({ ToolPageHead: () => <h1>PDF</h1> }));
vi.mock("@/components/ui/scroll-area", () => ({
  ScrollArea: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

beforeEach(() => {
  native.invoke.mockReset();
  native.open.mockReset().mockResolvedValue(null);
  native.getDocument.mockReset();
  native.alert.mockReset().mockResolvedValue(undefined);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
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
    promise: Promise.resolve({
      numPages: 1,
      destroy: vi.fn().mockResolvedValue(undefined),
      getPage: vi.fn().mockResolvedValue({
        getAnnotations: async () => annotations,
        getViewport: () => ({ width: 100, height: 100, scale: 1 }),
      }),
    }),
  });
  native.invoke.mockImplementation(async (command: string) => {
    if (command === "consume_startup_pdf") return "C:\\files\\annotations.pdf";
    if (command === "read_file_as_base64") return btoa("annotations");
    return undefined;
  });
  render(<PdfViewerPage />);
  for (const text of ["Current PDF.js body", "Legacy PDF body", "Current PDF.js author", "Legacy PDF author"])
    expect(await screen.findByText(text)).toBeInTheDocument();
  expect(screen.queryByText("Stale body")).not.toBeInTheDocument();
  expect(native.alert).not.toHaveBeenCalled();
});

it("keeps the newest Explorer-opened PDF when an earlier disk read finishes late", async () => {
  let finishEarlier!: (value: string) => void;
  const earlier = new Promise<string>((resolve) => {
    finishEarlier = resolve;
  });
  const paths = ["C:\\files\\earlier.pdf", "C:\\files\\latest.pdf"];
  const latest = {
    numPages: 2,
    destroy: vi.fn().mockResolvedValue(undefined),
    getPage: vi.fn().mockResolvedValue({
      getAnnotations: async () => [],
      getViewport: () => ({ width: 100, height: 100, scale: 1 }),
    }),
  };
  native.getDocument.mockReturnValue({ promise: Promise.resolve(latest) });
  native.invoke.mockImplementation(async (command: string, args?: { path: string }) => {
    if (command === "consume_startup_pdf") return paths.shift() ?? null;
    if (command === "read_file_as_base64") return args?.path.endsWith("earlier.pdf") ? earlier : btoa("latest");
    return undefined;
  });
  const view = render(<PdfViewerPage />);
  await waitFor(() =>
    expect(native.invoke).toHaveBeenCalledWith("read_file_as_base64", { path: "C:\\files\\earlier.pdf" }),
  );
  act(() => window.dispatchEvent(new Event("lml-open-pdf-pending")));
  await screen.findByText("1 / 2");
  await act(async () => finishEarlier(btoa("earlier")));
  expect(native.getDocument).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "在文件夹中显示" }));
  expect(native.invoke).toHaveBeenLastCalledWith("reveal_in_explorer", { path: "C:\\files\\latest.pdf" });
  expect(native.alert).not.toHaveBeenCalled();
  view.unmount();
  expect(latest.destroy).toHaveBeenCalledOnce();
});

it.each([
  { scale: 1, rotation: 0, converted: [10, 750, 30, 720] },
  { scale: 1.2, rotation: 0, converted: [12, 900, 36, 864] },
  { scale: 2, rotation: 0, converted: [20, 1500, 60, 1440] },
  { scale: 1.2, rotation: 90, converted: [60, 12, 96, 36] },
  { scale: 1.2, rotation: 180, converted: [708, 60, 684, 96] },
  { scale: 1.2, rotation: 270, converted: [900, 708, 864, 684] },
])("uses viewport coordinates exactly once at $scale / rotation $rotation", async ({ scale, converted }) => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as CanvasRenderingContext2D);
  const rect = [10, 50, 30, 80];
  const convert = vi.fn().mockReturnValue(converted);
  const page = {
    getAnnotations: async () => [{ id: "highlight", subtype: "Highlight", contents: "Coordinate annotation", rect }],
    getViewport: () => ({ width: 600 * scale, height: 800 * scale, scale, convertToViewportRectangle: convert }),
    render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
  };
  native.getDocument.mockReturnValue({
    promise: Promise.resolve({ numPages: 1, getPage: async () => page, destroy: vi.fn().mockResolvedValue(undefined) }),
  });
  native.invoke.mockImplementation(async (command: string) =>
    command === "consume_startup_pdf" ? "C:\\mock.pdf" : command === "read_file_as_base64" ? btoa("mock") : undefined,
  );
  const view = render(<PdfViewerPage />);
  await waitFor(() => expect(convert).toHaveBeenCalledWith(rect));
  const highlight = view.container.querySelector<HTMLElement>(".box-border");
  expect(highlight).toHaveStyle({
    left: `${Math.min(converted[0], converted[2])}px`,
    top: `${Math.min(converted[1], converted[3])}px`,
    width: `${Math.abs(converted[2] - converted[0])}px`,
    height: `${Math.abs(converted[3] - converted[1])}px`,
  });
  expect(native.alert).not.toHaveBeenCalled();
});

it("reports unreadable PDFs without constructing a document", async () => {
  native.invoke.mockImplementation(async (command: string) => {
    if (command === "consume_startup_pdf") return "C:\\mock.pdf";
    if (command === "read_file_as_base64") throw new Error("mock read denied");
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
  await waitFor(() => expect(native.invoke).toHaveBeenCalledWith("pick_pdf_file"));
  expect(native.open).not.toHaveBeenCalled();
  expect(native.invoke.mock.calls.some(([command]) => command === "read_file_as_base64")).toBe(false);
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
    if (command === "read_file_as_base64") {
      if (!granted) throw new Error("not granted");
      return btoa("pdf");
    }
    return null;
  });
  native.getDocument.mockReturnValue({
    promise: Promise.resolve({
      numPages: 1,
      destroy: async () => {},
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
  const doc = { numPages: 10, getPage, destroy: vi.fn().mockResolvedValue(undefined) };
  native.getDocument.mockReturnValue({ promise: Promise.resolve(doc) });
  native.invoke.mockImplementation(async (command: string) =>
    command === "consume_startup_pdf" ? "C:\\mock.pdf" : command === "read_file_as_base64" ? btoa("mock") : undefined,
  );
  render(<PdfViewerPage />);
  expect(await screen.findByText("1 / 10")).toBeInTheDocument();
  expect(screen.getByText("正在索引注释：0 / 10 页")).toBeInTheDocument();
  await waitFor(() => expect(getAnnotations).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("button", { name: "关闭文件" }));
  await act(async () => finish([{ id: "late", subtype: "Text", contents: "Late annotation" }]));
  expect(screen.queryByText("Late annotation")).not.toBeInTheDocument();
  expect(getPage.mock.calls.every(([page]) => page === 1)).toBe(true);
  expect(doc.destroy).toHaveBeenCalledOnce();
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
    promise: Promise.resolve({ numPages: 3, getPage, destroy: vi.fn().mockResolvedValue(undefined) }),
  });
  native.invoke.mockImplementation(async (command: string) =>
    command === "consume_startup_pdf" ? "C:\\mock.pdf" : command === "read_file_as_base64" ? btoa("mock") : undefined,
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
    command === "consume_startup_pdf" ? "C:\\mock.pdf" : command === "read_file_as_base64" ? btoa("mock") : undefined,
  );
  render(<PdfViewerPage />);
  await waitFor(() =>
    expect(native.alert).toHaveBeenCalledWith("加载失败", expect.stringContaining("mock malformed PDF")),
  );
  await waitFor(() => expect(destroy).toHaveBeenCalledOnce());
});

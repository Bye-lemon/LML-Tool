import { act, cleanup, render, waitFor, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import LookScannedPage from "@/pages/LookScannedPage";
import { defaultScanParams, type ScanDocument, type ScanPage } from "@/lib/look-scanned";
import { getVisualWorkbench, visualValueSetter } from "@/lib/visual/workspace";
const mock = vi.hoisted(() => ({ open: vi.fn(), process: vi.fn(), hash: vi.fn() }));
vi.mock("@/lib/look-scanned/page-source", () => ({ openScanPageSource: mock.open }));
vi.mock("@/lib/look-scanned/preview-client", () => ({ processScanImage: mock.process, hashScanBytes: mock.hash }));
vi.mock("@/lib/desktop-tasks", () => ({ setDesktopTask: vi.fn() }));
vi.mock("@/components/look-scanned/LookScannedParamsForm", () => ({ LookScannedParamsForm: () => null }));
vi.mock("@/components/look-scanned/LookScannedPreview", () => ({ LookScannedPreview: () => null }));
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const doc = (baseName: string): ScanDocument => ({
  kind: "pdf",
  baseName,
  pdfBytes: new Uint8Array([1]),
  seedBytes: new Uint8Array([1]),
});
const page = (width: number): ScanPage => ({
  imageData: new ImageData(width, 1),
  widthPt: width,
  heightPt: 1,
  label: "page",
});
const save = <T,>(key: string, value: T) => visualValueSetter("look-scanned", key, value)(value);
const resources = () => getVisualWorkbench("look-scanned")!.resources;
const source = (get: () => Promise<ScanPage>) => ({
  count: 1,
  cachedPages: 0,
  get: vi.fn(get),
  dispose: vi.fn().mockResolvedValue(undefined),
});
beforeEach(() => {
  vi.clearAllMocks();
  mock.open.mockReset();
  mock.process.mockImplementation(async (image) => image);
  mock.hash.mockResolvedValue("seed");
});
afterEach(cleanup);
function mount() {
  return render(
    <MemoryRouter>
      <TooltipProvider>
        <LookScannedPage />
      </TooltipProvider>
    </MemoryRouter>,
  );
}
it("hides the old DPI immediately, disposes its decoder, and only exposes the new page", async () => {
  const first = source(async () => page(2)),
    pending = deferred<ScanPage>(),
    second = source(() => pending.promise);
  mock.open.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
  save("doc", doc("first"));
  mount();
  await waitFor(() => expect(resources()[0]?.preview?.width).toBe(2));
  act(() => save("params", { ...defaultScanParams(), dpi: 600 }));
  expect(resources()).toEqual([]);
  expect(mock.open.mock.calls[0][2].aborted).toBe(true);
  await waitFor(() => expect(second.get).toHaveBeenCalled());
  await act(async () => pending.resolve(page(4)));
  await waitFor(() => expect(resources()[0]?.preview?.width).toBe(4));
  expect(first.dispose).toHaveBeenCalled();
});
it("ignores late previews from a replaced document and aborts on unmount", async () => {
  const pending = deferred<ImageData>(),
    first = source(async () => page(2)),
    second = source(async () => page(5));
  mock.open.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
  mock.process.mockImplementationOnce(() => pending.promise).mockImplementation(async (image) => image);
  save("doc", doc("first"));
  const view = mount();
  await waitFor(() => expect(mock.process).toHaveBeenCalledOnce());
  act(() => save("doc", doc("second")));
  expect(resources()).toEqual([]);
  await waitFor(() => expect(resources()[0]?.preview?.width).toBe(5));
  await act(async () => pending.resolve(new ImageData(9, 1)));
  expect(resources()[1].preview?.width).toBe(5);
  expect(mock.process.mock.calls[0][3].aborted).toBe(true);
  view.unmount();
  expect(second.dispose).toHaveBeenCalled();
});

it("does not publish a placeholder seed on failure and recovers with an explicit seed", async () => {
  mock.hash.mockRejectedValueOnce(new Error("hash failed"));
  mock.open.mockResolvedValue(source(async () => page(2)));
  save("doc", doc("failed"));
  mount();
  await waitFor(() => expect(screen.getByRole("button", { name: "清除" })).toBeEnabled());
  expect(getVisualWorkbench("look-scanned")!.params).toBeNull();
  expect(screen.getByRole("button", { name: "生成扫描 PDF" })).toBeDisabled();
  act(() => save("seedInput", "manual"));
  await waitFor(() => expect(resources()[1]?.preview?.width).toBe(2));
  expect(getVisualWorkbench("look-scanned")!.params).toMatchObject({ seed: "manual" });
  expect(screen.getByRole("button", { name: "生成扫描 PDF" })).toBeEnabled();
});

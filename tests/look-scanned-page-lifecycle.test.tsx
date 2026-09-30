import { act, cleanup, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import LookScannedPage from "@/pages/LookScannedPage";
import { defaultScanParams, type ScanDocument, type ScanPage } from "@/lib/look-scanned";
import { getVisualWorkbench, visualValueSetter } from "@/lib/visual/workspace";
const mock = vi.hoisted(() => ({ build: vi.fn() }));
vi.mock("@/lib/look-scanned", async (original) => ({
  ...(await original<typeof import("@/lib/look-scanned")>()),
  buildPagesFromDocument: mock.build,
}));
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
beforeEach(() => {
  vi.clearAllMocks();
  mock.build.mockReset();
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
it("hides pixels from the old DPI until the new rasterization is ready", async () => {
  const source = doc("first");
  const previous = page(2);
  save("doc", source);
  save("pages", [previous]);
  save("pageSource", { doc: source, dpi: defaultScanParams().dpi });
  const first = deferred<ScanPage[]>();
  const second = deferred<ScanPage[]>();
  mock.build.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  mount();
  expect(resources().find((item) => item.id === "source")?.image).toBe(previous.imageData);
  act(() => save("params", { ...defaultScanParams(), dpi: 600 }));
  expect(mock.build.mock.calls[0][2].aborted).toBe(true);
  expect(resources().find((item) => item.id === "source")?.image).toBeUndefined();
  expect(resources().find((item) => item.id === "result")).toBeUndefined();
  await act(async () => first.resolve([previous]));
  expect(resources().find((item) => item.id === "source")?.image).toBeUndefined();
  const next = page(4);
  await act(async () => second.resolve([next]));
  expect(resources().find((item) => item.id === "source")?.image).toBe(next.imageData);
});
it("does not share pages belonging to a replaced document", async () => {
  const firstDoc = doc("first");
  const secondDoc = doc("second");
  const previous = page(2);
  save("doc", firstDoc);
  save("pages", [previous]);
  save("pageSource", { doc: firstDoc, dpi: defaultScanParams().dpi });
  const first = deferred<ScanPage[]>();
  const second = deferred<ScanPage[]>();
  mock.build.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  mount();
  act(() => save("doc", secondDoc));
  expect(mock.build.mock.calls[0][2].aborted).toBe(true);
  expect(resources().find((item) => item.id === "source")?.image).toBeUndefined();
  await act(async () => first.resolve([previous]));
  expect(resources().find((item) => item.id === "source")?.image).toBeUndefined();
  const next = page(5);
  await act(async () => second.resolve([next]));
  expect(resources().find((item) => item.id === "source")?.image).toBe(next.imageData);
});

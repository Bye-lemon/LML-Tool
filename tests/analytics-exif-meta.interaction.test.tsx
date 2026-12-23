import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AnalyticsLabPage from "@/pages/AnalyticsLabPage";
import { resetVisualWorkspace } from "@/lib/visual/workspace";

const io = vi.hoisted(() => ({ decode: vi.fn() }));
vi.mock("@/lib/tools", () => ({ isTauriRuntime: () => false }));
vi.mock("@/lib/visual/image-io", async (original) => ({
  ...(await original<typeof import("@/lib/visual/image-io")>()),
  decodeImageBytes: io.decode,
}));
vi.mock("@/components/visual/VisualImageDropzone", () => ({
  VisualImageDropzone: ({ onFiles }: { onFiles: (files: FileList | File[]) => void }) => (
    <button
      onClick={() =>
        onFiles([
          {
            name: "photo.jpg",
            arrayBuffer: () => Promise.resolve(sampleBytes.slice().buffer),
          } as unknown as File,
        ])
      }
    >
      加载测试图片
    </button>
  ),
}));

vi.mock("@/components/visual/VisualWorkbench", () => ({
  VisualWorkbench: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/visual/AnalyticsPanels", () => ({
  HueHistChart: () => null,
  ImageDataThumb: () => null,
  PaletteRow: () => null,
  ProjectionCharts: () => null,
  QualityMetrics: () => null,
  RoiHistChart: () => null,
  StatsSummaryPanel: () => null,
}));
vi.mock("@/components/visual/HistogramCharts", () => ({
  HistogramCharts: () => null,
  ProfileLineChart: () => null,
}));

let sampleBytes: Uint8Array<ArrayBuffer> = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function u16le(n: number) {
  return [n & 0xff, (n >> 8) & 0xff];
}
function u32le(n: number) {
  return [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >> 24) & 0xff];
}
function u16be(n: number) {
  return [(n >> 8) & 0xff, n & 0xff];
}

/** 1x1 JPEG without EXIF (SOI..EOI), same fixture family as tests/image-exif.test.ts. */
function jpegWithoutExif(): Uint8Array<ArrayBuffer> {
  const b64 =
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCwAA8A/9k=";
  return new Uint8Array(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
}

/** 1x1 JPEG with APP1 EXIF: Make/Model/Orientation/ColorSpace/DateTime/dims. */
function jpegWithExif(): Uint8Array<ArrayBuffer> {
  const make = "TestCam\0";
  const model = "ModelX\0";
  const datetime = "2024:01:15 12:30:00\0";
  const tiff: number[] = [];
  const push = (...parts: Array<number | number[]>) => {
    for (const p of parts) {
      if (Array.isArray(p)) tiff.push(...p);
      else tiff.push(p);
    }
  };
  const entry = (tag: number, type: number, count: number, value: number) => [
    ...u16le(tag),
    ...u16le(type),
    ...u32le(count),
    ...u32le(value),
  ];
  push(0x49, 0x49, 0x2a, 0x00, ...u32le(8));
  const ifd0Count = 5;
  const afterIfd0 = 8 + 2 + ifd0Count * 12 + 4;
  let dataPtr = afterIfd0;
  const makeOff = dataPtr;
  dataPtr += make.length;
  const modelOff = dataPtr;
  dataPtr += model.length;
  const dtOff = dataPtr;
  dataPtr += datetime.length;
  const exifIfdOff = dataPtr;
  push(...u16le(ifd0Count));
  push(...entry(0x010f, 2, make.length, makeOff));
  push(...entry(0x0110, 2, model.length, modelOff));
  push(...entry(0x0112, 3, 1, 6));
  push(...entry(0x0132, 2, datetime.length, dtOff));
  push(...entry(0x8769, 4, 1, exifIfdOff));
  push(...u32le(0));
  for (const ch of make) push(ch.charCodeAt(0));
  for (const ch of model) push(ch.charCodeAt(0));
  for (const ch of datetime) push(ch.charCodeAt(0));
  const exifCount = 4;
  push(...u16le(exifCount));
  push(...entry(0xa001, 3, 1, 1));
  push(...entry(0xa002, 4, 1, 640));
  push(...entry(0xa003, 4, 1, 480));
  const dtoOff = exifIfdOff + 2 + exifCount * 12 + 4;
  push(...entry(0x9003, 2, datetime.length, dtoOff));
  push(...u32le(0));
  for (const ch of datetime) push(ch.charCodeAt(0));
  const exifPayload = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, ...tiff];
  const app1 = [0xff, 0xe1, ...u16be(exifPayload.length + 2), ...exifPayload];
  const body = jpegWithoutExif();
  const out = new Uint8Array(2 + app1.length + (body.length - 2));
  out.set(body.subarray(0, 2), 0);
  out.set(app1, 2);
  out.set(body.subarray(2), 2 + app1.length);
  return out;
}

async function openMetadataTab() {
  fireEvent.click(screen.getByRole("tab", { name: "元数据" }));
  await waitFor(() => expect(screen.getByRole("tab", { name: "元数据" })).toHaveAttribute("aria-selected", "true"));
}

beforeEach(() => {
  resetVisualWorkspace();
  // jsdom's canvas rejects the ImageData polyfill; stub it only for the profiler preview surface.
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
  getContext.mockReturnValue(null as unknown as CanvasRenderingContext2D);
  io.decode.mockReset();
  io.decode.mockResolvedValue({
    imageData: new ImageData(new Uint8ClampedArray([10, 20, 30, 255]), 1, 1),
    label: "photo.jpg",
  });
});

afterEach(() => {
  cleanup();
  resetVisualWorkspace();
  vi.restoreAllMocks();
});

describe("AnalyticsLabPage metadata tab EXIF rendering", () => {
  it("AC-06 shows image size, MIME type and EXIF fields for a JPEG with EXIF", async () => {
    sampleBytes = jpegWithExif();
    render(<AnalyticsLabPage />);
    fireEvent.click(screen.getByRole("button", { name: "加载测试图片" }));
    await waitFor(() => expect(io.decode).toHaveBeenCalled());
    await openMetadataTab();
    expect(screen.getByText("文件")).toBeInTheDocument();
    expect(screen.getByText("photo.jpg")).toBeInTheDocument();
    expect(screen.getByText("1×1")).toBeInTheDocument();
    expect(screen.getByText("image/jpeg")).toBeInTheDocument();
    expect(screen.getByText("Orientation")).toBeInTheDocument();
    expect(screen.getByText("ColorSpace")).toBeInTheDocument();
    expect(screen.getByText("Make")).toBeInTheDocument();
    expect(screen.getByText("TestCam")).toBeInTheDocument();
    expect(screen.getByText("Model")).toBeInTheDocument();
    expect(screen.getByText("ModelX")).toBeInTheDocument();
    expect(screen.getByText("DateTime")).toBeInTheDocument();
    expect(screen.getByText("sRGB")).toBeInTheDocument();
    expect(screen.queryByText("未检测到 EXIF 元数据")).not.toBeInTheDocument();
  });

  it("AC-06 shows the missing EXIF notice for a JPEG without metadata", async () => {
    sampleBytes = jpegWithoutExif();
    render(<AnalyticsLabPage />);
    fireEvent.click(screen.getByRole("button", { name: "加载测试图片" }));
    await waitFor(() => expect(io.decode).toHaveBeenCalled());
    await openMetadataTab();
    expect(screen.getByText("photo.jpg")).toBeInTheDocument();
    expect(screen.getByText("1×1")).toBeInTheDocument();
    expect(screen.getByText("image/jpeg")).toBeInTheDocument();
    expect(screen.getByText("未检测到 EXIF 元数据")).toBeInTheDocument();
    expect(screen.queryByText("Orientation")).not.toBeInTheDocument();
  });
});

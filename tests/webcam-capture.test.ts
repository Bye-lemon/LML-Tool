import { describe, expect, it, vi } from "vitest";
import {
  defaultFreezeFilename,
  formatCameraError,
  isPermissionDeniedError,
  stopMediaStream,
} from "../src/lib/webcam-capture";

function mockStream(trackCount: number): { stream: MediaStream; stops: ReturnType<typeof vi.fn>[] } {
  const stops = Array.from({ length: trackCount }, () => vi.fn());
  const stream = {
    getTracks: () => stops.map((stop) => ({ stop, kind: "video", readyState: "live" })),
  } as unknown as MediaStream;
  return { stream, stops };
}

describe("webcam-capture", () => {
  it("stopMediaStream stops every track", () => {
    const { stream, stops } = mockStream(2);
    stopMediaStream(stream);
    expect(stops[0]).toHaveBeenCalledTimes(1);
    expect(stops[1]).toHaveBeenCalledTimes(1);
  });

  it("stopMediaStream is a no-op for null/undefined", () => {
    expect(() => stopMediaStream(null)).not.toThrow();
    expect(() => stopMediaStream(undefined)).not.toThrow();
  });

  it("detects permission-denied errors", () => {
    expect(isPermissionDeniedError({ name: "NotAllowedError" })).toBe(true);
    expect(isPermissionDeniedError({ name: "PermissionDeniedError" })).toBe(true);
    expect(isPermissionDeniedError({ name: "NotFoundError" })).toBe(false);
    expect(isPermissionDeniedError(null)).toBe(false);
  });

  it("formats permission denied with clear Chinese copy", () => {
    const msg = formatCameraError({ name: "NotAllowedError", message: "Permission denied" });
    expect(msg).toContain("权限被拒绝");
    expect(msg).toContain("摄像头");
  });

  it("formats device-not-found and busy errors", () => {
    expect(formatCameraError({ name: "NotFoundError" })).toContain("未检测到");
    expect(formatCameraError({ name: "NotReadableError" })).toContain("占用");
  });

  it("builds a timestamped png filename", () => {
    expect(defaultFreezeFilename(new Date(2026, 7, 8, 12, 34, 56))).toBe("webcam-20260808-123456.png");
  });
});

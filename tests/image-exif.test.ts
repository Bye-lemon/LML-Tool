import { describe, expect, it } from "vitest";
import { parseImageExif, resolveImageSize, sniffImageMime } from "../src/lib/image-exif";

/** Minimal PNG signature + IHDR-sized stub (not a full image; enough for MIME sniff). */
function pngHeaderBytes(): Uint8Array {
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
}

/** 1×1 JPEG without EXIF (SOI…EOI). */
function jpegWithoutExif(): Uint8Array {
  const b64 =
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCwAA8A/9k=";
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

function u16le(n: number): number[] {
  return [n & 0xff, (n >> 8) & 0xff];
}
function u32le(n: number): number[] {
  return [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >> 24) & 0xff];
}
function u16be(n: number): number[] {
  return [(n >> 8) & 0xff, n & 0xff];
}

/** Minimal JPEG with APP1 EXIF (Make/Model/Orientation/ColorSpace/dims/DateTime). */
function jpegWithExif(): Uint8Array {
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
  const entry = (tag: number, type: number, count: number, valueOrOffset: number) => [
    ...u16le(tag),
    ...u16le(type),
    ...u32le(count),
    ...u32le(valueOrOffset),
  ];

  push(0x49, 0x49, 0x2a, 0x00, ...u32le(8));
  const ifd0Count = 5;
  const ifd0Start = 8;
  const afterIfd0 = ifd0Start + 2 + ifd0Count * 12 + 4;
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
  push(...entry(0x0112, 3, 1, 6)); // Orientation = 6 (Rotate 90 CW)
  push(...entry(0x0132, 2, datetime.length, dtOff));
  push(...entry(0x8769, 4, 1, exifIfdOff));
  push(...u32le(0));

  for (const ch of make) push(ch.charCodeAt(0));
  for (const ch of model) push(ch.charCodeAt(0));
  for (const ch of datetime) push(ch.charCodeAt(0));

  const exifCount = 4;
  push(...u16le(exifCount));
  push(...entry(0xa001, 3, 1, 1)); // ColorSpace sRGB
  push(...entry(0xa002, 4, 1, 640));
  push(...entry(0xa003, 4, 1, 480));
  const dtoOff = exifIfdOff + 2 + exifCount * 12 + 4;
  push(...entry(0x9003, 2, datetime.length, dtoOff));
  push(...u32le(0));
  for (const ch of datetime) push(ch.charCodeAt(0));

  const exifPayload = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, ...tiff];
  const app1Len = exifPayload.length + 2;
  const app1 = [0xff, 0xe1, ...u16be(app1Len), ...exifPayload];
  const body = jpegWithoutExif();
  const out = new Uint8Array(2 + app1.length + (body.length - 2));
  out.set(body.subarray(0, 2), 0);
  out.set(app1, 2);
  out.set(body.subarray(2), 2 + app1.length);
  return out;
}

describe("image-exif", () => {
  it("sniffs common image MIME types", () => {
    expect(sniffImageMime(jpegWithoutExif())).toBe("image/jpeg");
    expect(sniffImageMime(pngHeaderBytes())).toBe("image/png");
    expect(sniffImageMime(new Uint8Array([0x00, 0x01]))).toBeNull();
  });

  it("returns calm empty EXIF for JPEG without metadata", async () => {
    const meta = await parseImageExif(jpegWithoutExif());
    expect(meta.hasExif).toBe(false);
    expect(meta.mimeType).toBe("image/jpeg");
    expect(meta.make).toBeNull();
    expect(meta.model).toBeNull();
    expect(meta.orientation).toBeNull();
    expect(meta.colorSpace).toBeNull();
    expect(meta.dateTime).toBeNull();
  });

  it("parses Make/Model/Orientation/ColorSpace/dims/DateTime from EXIF JPEG", async () => {
    const meta = await parseImageExif(jpegWithExif());
    expect(meta.hasExif).toBe(true);
    expect(meta.mimeType).toBe("image/jpeg");
    expect(meta.make).toBe("TestCam");
    expect(meta.model).toBe("ModelX");
    expect(meta.orientation).toMatch(/90|Rotate|6/i);
    expect(meta.colorSpace).toBe("sRGB");
    expect(meta.width).toBe(640);
    expect(meta.height).toBe(480);
    expect(meta.dateTime).toBeTruthy();
    expect(meta.dateTime).toMatch(/2024/);
  });

  it("resolveImageSize prefers ImageData over EXIF", () => {
    const meta = {
      mimeType: "image/jpeg",
      width: 640,
      height: 480,
      orientation: null,
      colorSpace: null,
      make: null,
      model: null,
      dateTime: null,
      hasExif: true,
    };
    expect(resolveImageSize({ width: 100, height: 50 }, meta)).toEqual({ width: 100, height: 50 });
    expect(resolveImageSize(null, meta)).toEqual({ width: 640, height: 480 });
  });
});

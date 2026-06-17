import { describe, expect, it } from "vitest";
import {
  base64ToUint8Array,
  formatFileSize,
  resolvePath,
  splitBase64Input,
} from "../src/lib/base64";

describe("base64ToUint8Array", () => {
  it("decodes base64 payload", () => {
    const bytes = base64ToUint8Array(btoa("hello"));
    expect(new TextDecoder().decode(bytes)).toBe("hello");
  });
});

describe("formatFileSize", () => {
  it("formats byte sizes", () => {
    expect(formatFileSize(512)).toBe("512 B");
    expect(formatFileSize(2048)).toBe("2.0 KB");
    expect(formatFileSize(5 * 1024 * 1024)).toBe("5.00 MB");
    expect(formatFileSize(-1)).toBe("—");
  });
});

describe("resolvePath", () => {
  it("resolves string and object paths", () => {
    expect(resolvePath("/tmp/a")).toBe("/tmp/a");
    expect(resolvePath({ path: "/tmp/b" })).toBe("/tmp/b");
    expect(resolvePath(null)).toBe("");
  });
});

describe("splitBase64Input", () => {
  it("parses plain base64", () => {
    const result = splitBase64Input("aGVsbG8=");
    expect(result.valid).toBe(true);
    expect(result.mime).toBeNull();
    expect(result.payload).toBe("aGVsbG8=");
    expect(result.size).toBe(5);
  });

  it("parses data uri", () => {
    const result = splitBase64Input("data:text/plain;base64,aGVsbG8=");
    expect(result.valid).toBe(true);
    expect(result.mime).toBe("text/plain");
    expect(result.payload).toBe("aGVsbG8=");
  });

  it("rejects invalid data uri", () => {
    const result = splitBase64Input("data:invalid");
    expect(result.valid).toBe(false);
    expect(result.error).toBe("Data URI 格式无效");
  });

  it("returns invalid for blank input", () => {
    expect(splitBase64Input("   ").valid).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { messageContainsPath, splitMessagePaths } from "@/lib/modal-message";

describe("modal-message", () => {
  it("splits windows paths from prose", () => {
    const parts = splitMessagePaths(
      "首选 Python 与 PATH 已更新。 C:\\Python312\\python.exe 请新开终端。",
    );
    expect(parts.some((p) => p.type === "path" && p.value.includes("Python312"))).toBe(true);
  });

  it("detects path presence", () => {
    expect(messageContainsPath("C:\\Users\\test\\pip.exe")).toBe(true);
    expect(messageContainsPath("no paths here")).toBe(false);
  });
});

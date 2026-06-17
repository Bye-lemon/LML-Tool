import { describe, expect, it } from "vitest";
import { z } from "zod";
import { firstZodIssueMessage } from "../src/pages/settings/config-forms/useValidatedConfigFormRef";

describe("firstZodIssueMessage", () => {
  it("returns first issue message", () => {
    const schema = z.object({ name: z.string().min(1, "名称不能为空") });
    const result = schema.safeParse({ name: "" });
    if (result.success) throw new Error("expected failure");
    expect(firstZodIssueMessage(result.error)).toBe("名称不能为空");
  });

  it("falls back to default message", () => {
    const error = new z.ZodError([]);
    expect(firstZodIssueMessage(error)).toBe("表单校验失败");
  });
});

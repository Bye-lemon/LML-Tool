import { describe, expect, it } from "vitest";
import type { LintIssue, LintReport } from "@/lib/office-lint/types";
import { matchesPageFilter, pageFilterOptions } from "@/pages/DocLintPage";

function reportWith(parts: string[]): LintReport {
  const issues: LintIssue[] = parts.map((part, index) => ({
    ruleId: "pdf-metadata",
    severity: "info",
    message: "问题" + index,
    location: { part },
  }));
  return {
    format: "pdf",
    fileName: "document.pdf",
    issues,
    ruleCount: 1,
    fixableCount: 0,
    counts: { error: 0, warning: 0, info: issues.length },
    durationMs: 1,
  };
}

describe("PDF 页码筛选的前导零兼容", () => {
  it("page:01 与 page:1 按页号去重升序，选项值为 pdf:1 且显示第 1 页", () => {
    const report = reportWith(["page:01", "page:1", "page:002", "catalog"]);
    expect(pageFilterOptions(report)).toEqual([
      { value: "pdf:1", label: "第 1 页" },
      { value: "pdf:2", label: "第 2 页" },
    ]);
  });

  it("选中第 1 页时同时匹配 page:1 与 page:01，且不匹配其它 part", () => {
    const leadingZero: LintIssue = {
      ruleId: "pdf-metadata",
      severity: "info",
      message: "前导零",
      location: { part: "page:01" },
    };
    const plain: LintIssue = { ...leadingZero, message: "普通" };
    const other: LintIssue = { ...leadingZero, message: "其它", location: { part: "catalog" } };
    const nested: LintIssue = { ...leadingZero, message: "嵌套", location: { part: "page:1:sub" } };
    expect(matchesPageFilter(leadingZero, "pdf:1")).toBe(true);
    expect(matchesPageFilter(plain, "pdf:1")).toBe(true);
    expect(matchesPageFilter(other, "pdf:1")).toBe(false);
    expect(matchesPageFilter(nested, "pdf:1")).toBe(false);
    expect(matchesPageFilter(leadingZero, "pdf:2")).toBe(false);
    expect(matchesPageFilter(leadingZero, "__all__")).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import { buildLintReportMarkdown, issueLocationText } from "@/lib/office-lint/report";
import type { LintReport } from "@/lib/office-lint/types";

const REPORT: LintReport = {
  format: "xlsx",
  fileName: "季度报告.xlsx",
  ruleCount: 18,
  fixableCount: 2,
  durationMs: 12,
  counts: { error: 1, warning: 2, info: 0 },
  issues: [
    {
      ruleId: "xlsx-default-sheet-name",
      severity: "warning",
      message: "工作表仍使用默认名称「Sheet2」。",
      location: { sheet: "Sheet2" },
    },
    {
      ruleId: "xlsx-cell-errors",
      severity: "error",
      message: "包含 | 竖线的错误",
      location: { sheet: "Sheet1", cell: "B2" },
    },
    {
      ruleId: "unknown-rule",
      severity: "info",
      message: "未知规则",
    },
  ],
};

describe("lint report markdown", () => {
  it("renders counts, sorted issues, locations and escapes table cells", () => {
    const markdown = buildLintReportMarkdown(REPORT, { generatedAt: new Date(2026, 0, 2, 3, 4, 5) });
    expect(markdown).toContain("# 文档体检报告");
    expect(markdown).toContain("文件：季度报告.xlsx");
    expect(markdown).toContain("1 错误 / 2 警告 / 0 提示");
    expect(markdown).toContain("| 错误 | 公式错误值 | Sheet1 · B2 | 包含 \\| 竖线的错误 |");
    expect(markdown).toContain("默认工作表命名");
    expect(markdown).toContain("unknown-rule");
    expect(markdown).toContain("2026");
    // Errors are listed before warnings.
    expect(markdown.indexOf("公式错误值")).toBeLessThan(markdown.indexOf("默认工作表命名"));
  });

  it("adds the applied fix list", () => {
    const markdown = buildLintReportMarkdown(REPORT, {
      generatedAt: new Date(2026, 0, 2),
      fixedName: "季度报告-fixed.xlsx",
      changes: [{ ruleId: "xlsx-active-sheet-a1", message: "工作簿改为打开第一个工作表" }],
    });
    expect(markdown).toContain("修复副本：季度报告-fixed.xlsx");
    expect(markdown).toContain("## 已应用的修复");
    expect(markdown).toContain("活动页与 A1 光标：工作簿改为打开第一个工作表");
  });

  it("returns a clean report when there are no issues", () => {
    const markdown = buildLintReportMarkdown(
      { ...REPORT, issues: [], counts: { error: 0, warning: 0, info: 0 }, fixableCount: 0 },
      { generatedAt: new Date(2026, 0, 2) },
    );
    expect(markdown).toContain("未发现所选规则的问题。");
  });

  it("formats issue locations", () => {
    expect(issueLocationText(REPORT.issues[1])).toBe("Sheet1 · B2");
    expect(issueLocationText({ ruleId: "x", severity: "info", message: "m", location: { slide: 3 } })).toBe("第 3 页");
    expect(issueLocationText({ ruleId: "x", severity: "info", message: "m" })).toBe("");
  });
});

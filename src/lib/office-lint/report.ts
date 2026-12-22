import { RULE_BY_ID } from "./engine";
import type { FixChange, LintIssue, LintReport, Severity } from "./types";

export { summarizeDocumentStyles, topStyleCounts } from "./style-summary";
export type { StyleCount, StyleSummary } from "./types";

const SEVERITY_LABEL: Record<Severity, string> = { error: "错误", warning: "警告", info: "提示" };
const FORMAT_LABEL: Record<LintReport["format"], string> = {
  xlsx: "Excel",
  pptx: "PowerPoint",
  docx: "Word",
  pdf: "PDF",
};

function escapeCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

export function issueLocationText(issue: LintIssue): string {
  const location = issue.location;
  if (!location) return "";
  if (location.slide) return "第 " + location.slide + " 页" + (location.shape ? " · " + location.shape : "");
  if (location.sheet) return location.sheet + (location.cell ? " · " + location.cell : "");
  return location.part ?? "";
}

/** Markdown report shown to the user and saved as \`*-lint-report.md\`. */
export function buildLintReportMarkdown(
  report: LintReport,
  options: { fixedName?: string; changes?: FixChange[]; generatedAt?: Date } = {},
): string {
  const generatedAt = options.generatedAt ?? new Date();
  const lines: string[] = [];
  lines.push("# 文档体检报告");
  lines.push("");
  lines.push("- 文件：" + report.fileName);
  lines.push("- 格式：" + FORMAT_LABEL[report.format]);
  lines.push("- 检查时间：" + generatedAt.toLocaleString("zh-CN", { hour12: false }));
  lines.push("- 生效规则：" + report.ruleCount + " 条");
  lines.push(
    "- 结果：" + report.counts.error + " 错误 / " + report.counts.warning + " 警告 / " + report.counts.info + " 提示",
  );
  lines.push("- 可自动修复：" + report.fixableCount + " 项");
  if (options.fixedName) lines.push("- 修复副本：" + options.fixedName);
  lines.push("");

  if (report.issues.length === 0) {
    lines.push("## 问题清单");
    lines.push("");
    lines.push("未发现所选规则的问题。");
  } else {
    lines.push("## 问题清单");
    lines.push("");
    lines.push("| 级别 | 规则 | 位置 | 说明 |");
    lines.push("| --- | --- | --- | --- |");
    const sorted = [...report.issues].sort((left, right) => severityRank(left.severity) - severityRank(right.severity));
    for (const issue of sorted) {
      const rule = RULE_BY_ID.get(issue.ruleId);
      lines.push(
        "| " +
          SEVERITY_LABEL[issue.severity] +
          " | " +
          escapeCell(rule?.label ?? issue.ruleId) +
          " | " +
          escapeCell(issueLocationText(issue)) +
          " | " +
          escapeCell(issue.message) +
          " |",
      );
    }
  }

  if (options.changes && options.changes.length > 0) {
    lines.push("");
    lines.push("## 已应用的修复");
    lines.push("");
    for (const change of options.changes) {
      const rule = RULE_BY_ID.get(change.ruleId);
      lines.push("- " + (rule?.label ?? change.ruleId) + "：" + change.message);
    }
  }

  lines.push("");
  lines.push("> 语义一致性、日语敬语、核心结论、Z 法则与客户信息脱敏等需要人工或 AI 判断的项目不在本地规则内。");
  lines.push("");
  return lines.join("\n");
}

function severityRank(severity: Severity): number {
  return severity === "error" ? 0 : severity === "warning" ? 1 : 2;
}

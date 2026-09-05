import { describe, expect, it } from "vitest";
import { codeStatsCsv, filterSortStats, languageDistribution, parseCodeExcludes, percentage } from "@/lib/code-stats";
import type { CodeLanguageStats } from "@/types/code-stats";

const rows: CodeLanguageStats[] = [
  { language: "Rust", files: 2, code: 20, comments: 4, blanks: 1, lines: 25 },
  { language: "TypeScript", files: 3, code: 100, comments: 0, blanks: 0, lines: 100 },
  { language: "Python", files: 1, code: 0, comments: 10, blanks: 0, lines: 10 },
];

describe("code statistics presentation", () => {
  it("preserves totals when grouping small languages and handles zero code", () => {
    const chart = languageDistribution(rows, 1);
    expect(chart).toMatchObject([
      { name: "TypeScript", value: 100 },
      { name: "其他 1 种语言", value: 20 },
    ]);
    expect(chart.reduce((sum, row) => sum + row.value, 0)).toBe(120);
    expect(languageDistribution([rows[2]!])).toEqual([]);
    expect(percentage(0, 0)).toBe(0);
  });
  it("filters and sorts without changing source results", () => {
    const copy = structuredClone(rows);
    expect(filterSortStats(rows, "script", "", { key: "code", direction: "desc" }).map((r) => r.language)).toEqual([
      "TypeScript",
    ]);
    expect(filterSortStats(rows, "", "Python", { key: "comments", direction: "asc" }).map((r) => r.language)).toEqual([
      "Python",
    ]);
    expect(filterSortStats(rows, "", "", { key: "code", direction: "desc" }).map((r) => r.code)).toEqual([100, 20, 0]);
    languageDistribution(rows);
    expect(rows).toEqual(copy);
  });
  it("keeps glob syntax and spaces in paths intact", () => {
    expect(parseCodeExcludes(" node_modules\r\n\nfolder with spaces\n**/*.min.js\nnode_modules\n")).toEqual([
      "node_modules",
      "folder with spaces",
      "**/*.min.js",
    ]);
  });
  it("exports all rows as UTF-8 CSV with quotes and spreadsheet formula protection", () => {
    const csv = codeStatsCsv(
      [{ path: '=文件,"demo".rs', language: "Rust", code: 1, comments: 0, blanks: 0, lines: 1 }],
      "files",
    );
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain('"\'=文件,""demo"".rs"');
    expect(csv).toContain('"1","0","0","1"');
  });
});

import { describe, expect, it } from "vitest";
import { escapeHtml, titleWithHint } from "../src/lib/html";

describe("escapeHtml", () => {
  it("escapes html special characters", () => {
    const escaped = escapeHtml(`<script>&</script>`);
    expect(escaped).not.toContain("<script>");
    expect(escaped).toContain("&lt;");
    expect(escaped).toContain("&amp;");
  });
});

describe("titleWithHint", () => {
  it("wraps title with hint abbr", () => {
    const html = titleWithHint("标题", `说明 <test>`);
    expect(html).toContain("标题");
    expect(html).toContain('class="hint-trigger"');
    expect(html).not.toContain("<test>");
  });

  it("handles empty hint", () => {
    expect(titleWithHint("标题", "")).toContain("标题");
  });
});

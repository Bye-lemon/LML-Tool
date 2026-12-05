import { describe, expect, it } from "vitest";
import { RULE_BY_ID, fixOfficeFile, lintOfficeFile, type LintProgress } from "@/lib/office-lint/engine";
import { writeZip } from "@/lib/office-lint/zip";

/** Minimal workbook whose two sheets differ in zoom and both still show gridlines / default names. */
const XLSX_PARTS: Record<string, string> = {
  "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`,
  "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Sheet1" sheetId="1" r:id="rId1"/>
    <sheet name="Sheet2" sheetId="2" r:id="rId2"/>
  </sheets>
</workbook>`,
  "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
</Relationships>`,
  "xl/worksheets/sheet1.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews><sheetView zoomScale="80"/></sheetViews>
  <sheetData/>
</worksheet>`,
  "xl/worksheets/sheet2.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews><sheetView zoomScale="100"/></sheetViews>
  <sheetData/>
</worksheet>`,
};

async function pack(parts: Record<string, string> = XLSX_PARTS): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  return writeZip(Object.entries(parts).map(([name, value]) => ({ name, data: encoder.encode(value) })));
}

/** Catalog order for these ids is uniform-zoom -> default-sheet-name -> gridlines. */
const LINT_RULE_IDS = ["xlsx-uniform-zoom", "xlsx-default-sheet-name", "xlsx-gridlines"];
const FIX_RULE_IDS = ["xlsx-uniform-zoom", "xlsx-gridlines"];

function labelOf(ruleId: string): string {
  const label = RULE_BY_ID.get(ruleId)?.label;
  if (!label) throw new Error("missing rule " + ruleId);
  return label;
}

function phasesOf(events: LintProgress[]): LintProgress["phase"][] {
  const phases: LintProgress["phase"][] = [];
  for (const event of events) {
    if (phases[phases.length - 1] !== event.phase) phases.push(event.phase);
  }
  return phases;
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
    return null;
  } catch (error) {
    return error;
  }
}

describe("office lint engine / progress and cancellation", () => {
  it("reports parse progress first, then one rules progress per executed rule", async () => {
    const events: LintProgress[] = [];
    const report = await lintOfficeFile(await pack(), "sample.xlsx", LINT_RULE_IDS, {
      onProgress: (progress) => events.push(progress),
    });

    expect(events[0]).toEqual({ phase: "parse", completed: 0, total: 1, label: "解析文件" });
    expect(phasesOf(events)).toEqual(["parse", "rules"]);

    const parseEvents = events.filter((event) => event.phase === "parse");
    expect(parseEvents.map((event) => event.completed)).toEqual([0, 1]);
    expect(parseEvents.every((event) => event.total === 1)).toBe(true);

    const ruleEvents = events.filter((event) => event.phase === "rules");
    expect(ruleEvents[0]).toEqual({ phase: "rules", completed: 0, total: LINT_RULE_IDS.length });
    expect(ruleEvents.slice(1).map((event) => event.completed)).toEqual([1, 2, 3]);
    expect(ruleEvents.slice(1).map((event) => event.label)).toEqual(LINT_RULE_IDS.map(labelOf));
    expect(ruleEvents.every((event) => event.total === LINT_RULE_IDS.length)).toBe(true);

    // Progress never moves backwards inside one phase.
    for (const event of events) {
      const index = events.indexOf(event);
      const previous = events[index - 1];
      if (previous && previous.phase === event.phase)
        expect(event.completed).toBeGreaterThanOrEqual(previous.completed);
    }

    // The callback is informative only: results stay identical to a plain run.
    expect(report.ruleCount).toBe(LINT_RULE_IDS.length);
    expect(new Set(report.issues.map((issue) => issue.ruleId))).toEqual(new Set(LINT_RULE_IDS));
    expect(report.issues.filter((issue) => issue.ruleId === "xlsx-default-sheet-name")).toHaveLength(2);
  });

  it("stops between rules when aborted and rejects without a report", async () => {
    const controller = new AbortController();
    const events: LintProgress[] = [];
    const error = await rejection(
      lintOfficeFile(await pack(), "sample.xlsx", LINT_RULE_IDS, {
        signal: controller.signal,
        onProgress: (progress) => {
          events.push(progress);
          if (progress.phase === "rules" && progress.completed === 1) controller.abort();
        },
      }),
    );

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).name).toBe("AbortError");
    const completedRules = events.filter((event) => event.phase === "rules" && event.completed > 0);
    expect(completedRules).toHaveLength(1);
    expect(completedRules[0]?.label).toBe(labelOf(LINT_RULE_IDS[0]));
    expect(events.some((event) => event.phase === "fix" || event.phase === "save")).toBe(false);
  });

  it("rejects an already aborted run before doing any rule work", async () => {
    const controller = new AbortController();
    controller.abort();
    const events: LintProgress[] = [];
    const error = await rejection(
      lintOfficeFile(await pack(), "sample.xlsx", LINT_RULE_IDS, {
        signal: controller.signal,
        onProgress: (progress) => events.push(progress),
      }),
    );

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).name).toBe("AbortError");
    expect(events).toEqual([{ phase: "parse", completed: 0, total: 1, label: "解析文件" }]);
  });

  it("runs fix progress as parse -> fix -> save and keeps the fixed workbook stable", async () => {
    const events: LintProgress[] = [];
    const fixed = await fixOfficeFile(await pack(), "sample.xlsx", FIX_RULE_IDS, {
      onProgress: (progress) => events.push(progress),
    });

    expect(phasesOf(events)).toEqual(["parse", "fix", "save"]);
    const fixEvents = events.filter((event) => event.phase === "fix");
    expect(fixEvents[0]).toEqual({ phase: "fix", completed: 0, total: FIX_RULE_IDS.length });
    expect(fixEvents.slice(1).map((event) => event.completed)).toEqual([1, 2]);
    expect(fixEvents.slice(1).map((event) => event.label)).toEqual(FIX_RULE_IDS.map(labelOf));
    const saveEvents = events.filter((event) => event.phase === "save");
    expect(saveEvents.map((event) => event.completed)).toEqual([0, 1]);
    expect(saveEvents.every((event) => event.total === 1 && event.label === "保存文件")).toBe(true);

    expect(fixed.changes.map((change) => change.ruleId)).toEqual(FIX_RULE_IDS);
    const afterFix = await lintOfficeFile(fixed.bytes, "sample.xlsx", FIX_RULE_IDS);
    expect(afterFix.issues).toHaveLength(0);

    // Fixing twice is a no-op (rules stay idempotent through the new pipeline).
    const twice = await fixOfficeFile(fixed.bytes, "sample.xlsx", FIX_RULE_IDS);
    expect(twice.changes).toHaveLength(0);
  });

  it("aborts a fix before saving and never resolves with output", async () => {
    const controller = new AbortController();
    const events: LintProgress[] = [];
    const error = await rejection(
      fixOfficeFile(await pack(), "sample.xlsx", FIX_RULE_IDS, {
        signal: controller.signal,
        onProgress: (progress) => {
          events.push(progress);
          if (progress.phase === "fix" && progress.completed === 1) controller.abort();
        },
      }),
    );

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).name).toBe("AbortError");
    expect(events.filter((event) => event.phase === "fix" && event.completed > 0)).toHaveLength(1);
    expect(events.filter((event) => event.phase === "save")).toHaveLength(0);
  });

  it("keeps the default behavior when no options are passed", async () => {
    const bytes = await pack();
    const plain = await lintOfficeFile(bytes, "sample.xlsx", LINT_RULE_IDS);
    const watched = await lintOfficeFile(bytes, "sample.xlsx", LINT_RULE_IDS, { onProgress: () => {} });

    expect(watched.format).toBe(plain.format);
    expect(watched.fileName).toBe(plain.fileName);
    expect(watched.ruleCount).toBe(plain.ruleCount);
    expect(watched.fixableCount).toBe(plain.fixableCount);
    expect(watched.counts).toEqual(plain.counts);
    expect(watched.issues).toEqual(plain.issues);
  });
});

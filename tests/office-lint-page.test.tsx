import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import DocLintPage from "@/pages/DocLintPage";
import { writeZip } from "@/lib/office-lint/zip";

const XLSX_PARTS: Record<string, string> = {
  "[Content_Types].xml":
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>',
  "_rels/.rels":
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  "xl/workbook.xml":
    '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>',
  "xl/_rels/workbook.xml.rels":
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
  "xl/worksheets/sheet1.xml":
    '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView><selection activeCell="B2" sqref="B2"/></sheetView></sheetViews><sheetData><row r="1"><c r="A1"><v>1000</v></c></row></sheetData></worksheet>',
};

async function buildFile(): Promise<File> {
  const encoder = new TextEncoder();
  const bytes = await writeZip(
    Object.entries(XLSX_PARTS).map(([name, value]) => ({ name, data: encoder.encode(value) })),
  );
  return new File([Uint8Array.from(bytes)], "sample.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}

afterEach(cleanup);

describe("DocLintPage", () => {
  it("renders the rule catalog and empty state", () => {
    render(<DocLintPage />);
    expect(screen.getByRole("heading", { name: "文档体检" })).toBeInTheDocument();
    expect(screen.getByText("检查规则")).toBeInTheDocument();
    expect(screen.getByText("活动页与 A1 光标")).toBeInTheDocument();
    expect(screen.getByText("切换效果")).toBeInTheDocument();
    expect(screen.getByText("拖入文档开始体检")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "导出报告" })).not.toBeInTheDocument();
  });

  it("filters the rule catalog by keyword and fixable state", () => {
    render(<DocLintPage />);
    const search = screen.getByLabelText("筛选规则");
    fireEvent.change(search, { target: { value: "字体" } });
    expect(screen.queryByText("切换效果")).not.toBeInTheDocument();
    expect(screen.getAllByText("字体规范").length).toBeGreaterThan(0);

    fireEvent.change(search, { target: { value: "不存在的规则" } });
    expect(screen.getByText("没有匹配的规则。")).toBeInTheDocument();

    fireEvent.change(search, { target: { value: "" } });
    fireEvent.click(screen.getByLabelText("仅显示可修复规则"));
    expect(screen.getByText("活动页与 A1 光标")).toBeInTheDocument();
    expect(screen.queryByText("公式错误值")).not.toBeInTheDocument();
  });

  it("shows results, severity filters and fix actions after a file is dropped", async () => {
    const { container } = render(<DocLintPage />);
    const input = container.querySelector('input[type="file"]');
    expect(input).not.toBeNull();
    fireEvent.change(input!, { target: { files: [await buildFile()] } });

    await waitFor(() => expect(screen.getByText(/显示 \d+\/\d+ 个问题/)).toBeInTheDocument(), { timeout: 20000 });
    expect(screen.getByRole("button", { name: /自动修复/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "导出报告" })).not.toBeDisabled();
    expect(screen.getByRole("button", { name: /警告/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /警告/ }));
    expect(screen.getByRole("button", { name: "清除筛选" })).toBeInTheDocument();
  });

  it("previews fixes, offers per-rule repair and rule presets", async () => {
    const { container } = render(<DocLintPage />);
    const input = container.querySelector('input[type="file"]');
    fireEvent.change(input!, { target: { files: [await buildFile()] } });
    await waitFor(() => expect(screen.getByText(/显示 \d+\/\d+ 个问题/)).toBeInTheDocument(), { timeout: 20000 });

    fireEvent.click(screen.getByRole("button", { name: /自动修复/ }));
    expect(await screen.findByText("确认自动修复", undefined, { timeout: 20000 })).toBeInTheDocument();
    expect(screen.getByText(/原文件保持不变/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByText("确认自动修复")).not.toBeInTheDocument());

    const presetsTab = screen.getByRole("tab", { name: "预设" });
    fireEvent.mouseDown(presetsTab);
    fireEvent.click(presetsTab);
    expect(screen.getByText("对外交付")).toBeInTheDocument();
    expect(screen.getByText("仅格式")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "规则" }));

    const repairButtons = screen.getAllByRole("button", { name: /只修复规则/ });
    expect(repairButtons.length).toBeGreaterThan(0);
    fireEvent.click(repairButtons[0]);
    expect(await screen.findByText("确认自动修复", undefined, { timeout: 20000 })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
  });
});

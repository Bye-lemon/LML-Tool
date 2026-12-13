import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STATE_COPY } from "@/lib/state-copy";
import DocLintPage from "@/pages/DocLintPage";
import { writeZip } from "@/lib/office-lint/zip";

const modals = vi.hoisted(() => ({ confirm: vi.fn() }));
vi.mock("@/components/layout/ConfirmProvider", () => ({ useModals: () => ({ showConfirm: modals.confirm }) }));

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
beforeEach(() => {
  modals.confirm.mockReset();
  localStorage.clear();
});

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
    expect(screen.getAllByText(STATE_COPY["no-results"].title).length).toBeGreaterThan(0);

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

  it("confirms before removing a file that has a report", async () => {
    const { container } = render(<DocLintPage />);
    const input = container.querySelector('input[type="file"]');
    fireEvent.change(input!, { target: { files: [await buildFile()] } });
    await waitFor(() => expect(screen.getByText(/显示 \d+\/\d+ 个问题/)).toBeInTheDocument(), { timeout: 20000 });

    modals.confirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole("button", { name: "移除文件" }));
    await waitFor(() => expect(modals.confirm).toHaveBeenCalledTimes(1));
    expect(modals.confirm).toHaveBeenCalledWith(
      "移除文件",
      expect.stringContaining("检测报告"),
      expect.objectContaining({ danger: true, confirmText: "移除" }),
    );
    expect(modals.confirm.mock.calls[0][1]).toContain("修复副本");
    expect(screen.getByText("sample.xlsx")).toBeInTheDocument();

    modals.confirm.mockResolvedValueOnce(true);
    fireEvent.click(screen.getByRole("button", { name: "移除文件" }));
    await waitFor(() => expect(screen.getByText("拖入文档开始体检")).toBeInTheDocument());
  });

  it("confirms before replacing a file whose report would be discarded", async () => {
    const { container } = render(<DocLintPage />);
    const input = container.querySelector('input[type="file"]');
    fireEvent.change(input!, { target: { files: [await buildFile()] } });
    await waitFor(() => expect(screen.getByText(/显示 \d+\/\d+ 个问题/)).toBeInTheDocument(), { timeout: 20000 });

    modals.confirm.mockResolvedValueOnce(false);
    const replacement = await buildFile();
    fireEvent.change(screen.getByLabelText("更换文件", { selector: "input" }), {
      target: { files: [replacement] },
    });
    await waitFor(() => expect(modals.confirm).toHaveBeenCalledTimes(1));
    expect(modals.confirm).toHaveBeenCalledWith(
      "更换文件",
      expect.stringContaining("检测报告"),
      expect.objectContaining({ danger: true, confirmText: "更换文件" }),
    );
    expect(screen.getByText("sample.xlsx")).toBeInTheDocument();
  });

  it("修改规则后保留旧报告并标记待重检，手动重检才更新", async () => {
    const { container } = render(<DocLintPage />);
    const input = container.querySelector('input[type="file"]');
    fireEvent.change(input!, { target: { files: [await buildFile()] } });
    await waitFor(() => expect(screen.getByText(/显示 \d+\/\d+ 个问题/)).toBeInTheDocument(), { timeout: 20000 });

    const initialCountText = screen.getByText(/\d+ 条规则 · 用时/).textContent ?? "";
    const initialRuleCount = Number(initialCountText.match(/(\d+) 条规则/)?.[1]);
    expect(initialRuleCount).toBeGreaterThan(0);

    // 取消勾选一条默认启用的规则：不应自动重跑，也不应清空当前报告。
    fireEvent.click(screen.getByLabelText("活动页与 A1 光标"));

    expect(screen.getByText(/显示 \d+\/\d+ 个问题/)).toBeInTheDocument();
    expect(screen.getByText(/规则已更改/)).toBeInTheDocument();
    expect(screen.getByText(/待重检/)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(initialRuleCount + " 条规则 · 用时"))).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "按新规则重检" }));
    await waitFor(
      () => expect(screen.getByText(new RegExp(initialRuleCount - 1 + " 条规则 · 用时"))).toBeInTheDocument(),
      { timeout: 20000 },
    );
    expect(screen.queryByText(/规则已更改/)).not.toBeInTheDocument();
    expect(screen.queryByText(/待重检/)).not.toBeInTheDocument();
  });
});

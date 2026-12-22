import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DocLintPage from "@/pages/DocLintPage";
import { XLSX_MIME, fileFromBytes, xlsxBytes, xlsxFile } from "./ux-acceptance-helpers";

const modals = vi.hoisted(() => ({ confirm: vi.fn() }));
vi.mock("@/components/layout/ConfirmProvider", () => ({ useModals: () => ({ showConfirm: modals.confirm }) }));

async function waitForReport(): Promise<void> {
  await waitFor(() => expect(screen.getByText(/显示 \d+\/\d+ 个问题/)).toBeInTheDocument(), { timeout: 20000 });
}

function replaceInput(): HTMLInputElement {
  return screen.getByLabelText("更换文件", { selector: "input" }) as HTMLInputElement;
}

beforeEach(() => {
  localStorage.clear();
  modals.confirm.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("DocLintPage replace confirmation", () => {
  it("Ctrl+O confirmed selection replaces without a second confirm", async () => {
    vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    const { container } = render(<DocLintPage />);
    const initialInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(initialInput, { target: { files: [await xlsxFile()] } });
    await waitForReport();

    modals.confirm.mockResolvedValueOnce(true);
    const heading = screen.getByRole("heading", { name: "文档体检" });
    fireEvent.keyDown(heading, { key: "o", code: "KeyO", ctrlKey: true });
    await waitFor(() => expect(modals.confirm).toHaveBeenCalledTimes(1));

    const replacement = await fileFromBytes("replacement.xlsx", await xlsxBytes(), XLSX_MIME);
    fireEvent.change(replaceInput(), { target: { files: [replacement] } });
    await waitFor(() => expect(screen.getByText("replacement.xlsx")).toBeInTheDocument(), { timeout: 20000 });
    expect(modals.confirm).toHaveBeenCalledTimes(1);
  });

  it("cancelling the system picker after Ctrl+O still confirms a later replacement", async () => {
    vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    const { container } = render(<DocLintPage />);
    const initialInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(initialInput, { target: { files: [await xlsxFile()] } });
    await waitForReport();

    modals.confirm.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const heading = screen.getByRole("heading", { name: "文档体检" });
    fireEvent.keyDown(heading, { key: "o", code: "KeyO", ctrlKey: true });
    await waitFor(() => expect(modals.confirm).toHaveBeenCalledTimes(1));

    const input = replaceInput();
    input.dispatchEvent(new Event("cancel"));
    const replacement = await fileFromBytes("replacement.xlsx", await xlsxBytes(), XLSX_MIME);
    fireEvent.change(input, { target: { files: [replacement] } });
    await waitFor(() => expect(modals.confirm).toHaveBeenCalledTimes(2));
    expect(screen.getByText("sample.xlsx")).toBeInTheDocument();
  });

  it("dropping a replacement file always confirms", async () => {
    const { container } = render(<DocLintPage />);
    const initialInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(initialInput, { target: { files: [await xlsxFile()] } });
    await waitForReport();

    modals.confirm.mockResolvedValueOnce(false);
    const zone = screen.getByRole("button", { name: "更换文件" }).closest('[data-slot="file-input-dropzone"]');
    expect(zone).not.toBeNull();
    const replacement = await fileFromBytes("replacement.xlsx", await xlsxBytes(), XLSX_MIME);
    fireEvent.drop(zone as HTMLElement, {
      dataTransfer: { files: [replacement], types: ["Files"], items: [] },
    });
    await waitFor(() => expect(modals.confirm).toHaveBeenCalledTimes(1));
    expect(screen.getByText("sample.xlsx")).toBeInTheDocument();
  });
});

describe("DocLintPage file loading races", () => {
  it("keeps only the latest selection when two files are chosen quickly", async () => {
    const bytes = await xlsxBytes();
    const first = await fileFromBytes("first.xlsx", bytes, XLSX_MIME);
    const second = await fileFromBytes("second.xlsx", bytes, XLSX_MIME);
    const original = File.prototype.arrayBuffer;
    vi.spyOn(File.prototype, "arrayBuffer").mockImplementation(function (this: File) {
      const result = original.call(this);
      if (this.name === "first.xlsx") {
        return new Promise((resolve) => setTimeout(() => void result.then(resolve), 80));
      }
      return result;
    });

    const { container } = render(<DocLintPage />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [first] } });
    fireEvent.change(input, { target: { files: [second] } });
    await waitForReport();
    expect(screen.getByText("second.xlsx")).toBeInTheDocument();

    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(screen.getByText("second.xlsx")).toBeInTheDocument();
    expect(screen.queryByText("first.xlsx")).not.toBeInTheDocument();
  });
});

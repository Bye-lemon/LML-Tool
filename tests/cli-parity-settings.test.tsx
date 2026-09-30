import { render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import CliParitySettings from "@/pages/settings/CliParitySettings";

it("exposes the CLI and GUI comparison table as a keyboard-scrollable, semantic table", () => {
  render(<CliParitySettings />);

  const region = screen.getByRole("region", { name: "CLI 与 GUI 命令对照表，可横向滚动" });
  expect(region).toHaveAttribute("tabindex", "0");
  expect(region).toHaveClass("overflow-x-auto", "focus-windows");

  const table = within(region).getByRole("table", { name: "CLI 与 GUI 命令对照表" });
  const headers = within(table).getAllByRole("columnheader");
  expect(headers.map((header) => header.textContent)).toEqual(["功能", "CLI", "GUI", "备注"]);
  expect(headers.every((header) => header.getAttribute("scope") === "col")).toBe(true);
  expect(within(table).getAllByRole("rowheader")).toHaveLength(17);
});

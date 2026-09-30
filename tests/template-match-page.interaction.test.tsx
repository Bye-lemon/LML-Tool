import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it } from "vitest";
import TemplateMatchPage from "@/pages/TemplateMatchPage";
import { resetVisualWorkspace, visualValueSetter } from "@/lib/visual/workspace";

beforeEach(resetVisualWorkspace);
afterEach(() => {
  cleanup();
  resetVisualWorkspace();
});

it("announces invalid input and exposes toggle state to assistive technology", async () => {
  visualValueSetter<ImageData | null>("template-match", "haystack", null)(new ImageData(2, 2));
  visualValueSetter<ImageData | null>("template-match", "needle", null)(new ImageData(3, 2));
  visualValueSetter<string | null>("template-match", "hayLabel", null)("same.png");
  visualValueSetter<string | null>("template-match", "needleLabel", null)("same.png");

  render(<TemplateMatchPage />);

  expect(await screen.findByRole("status")).toHaveTextContent("模板尺寸不能大于主图");
  expect(screen.getByText("模板大于主图，无法计算匹配结果")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "主图 · same.png" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "模板 · same.png" })).toBeEnabled();
  expect(screen.getByRole("combobox", { name: "匹配方法" })).toBeEnabled();

  const multiscale = screen.getByRole("button", { name: "关闭" });
  expect(multiscale).toHaveAttribute("aria-pressed", "false");
  await userEvent.click(multiscale);
  expect(screen.getByRole("button", { name: "已启用" })).toHaveAttribute("aria-pressed", "true");

  const previewMode = screen.getByRole("button", { name: "主图 + 框" });
  expect(previewMode).toHaveAttribute("aria-pressed", "false");
  await userEvent.click(previewMode);
  expect(screen.getByRole("button", { name: "热力图" })).toHaveAttribute("aria-pressed", "true");
  await userEvent.click(screen.getByRole("button", { name: "清除" }));
  expect(screen.getByRole("button", { name: "选择主图" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "选择模板" })).toBeEnabled();
});

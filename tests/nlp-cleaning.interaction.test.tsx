import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import TextCleaningPage from "@/pages/nlp/TextCleaningPage";
import { setNlpText } from "@/lib/nlp-workspace";
afterEach(cleanup);
it("previews transformations before explicit apply and supports undo", () => {
  setNlpText("Ａ  B");
  render(<TextCleaningPage />);
  fireEvent.click(screen.getByRole("checkbox", { name: "NFKC 规范化" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "合并横向空白" }));
  expect(screen.getByLabelText("清洗结果")).toHaveValue("A B");
  expect(screen.getByLabelText("原文")).toHaveValue("Ａ  B");
  fireEvent.click(screen.getByRole("button", { name: "应用到当前输入" }));
  expect(screen.getByLabelText("原文")).toHaveValue("A B");
  fireEvent.click(screen.getByRole("button", { name: "撤销应用" }));
  expect(screen.getByLabelText("原文")).toHaveValue("Ａ  B");
  fireEvent.click(screen.getByRole("button", { name: "撤销步骤设置" }));
  expect(screen.getByRole("checkbox", { name: "合并横向空白" })).not.toBeChecked();
});
it("imports a recipe only after validation and leaves shared input untouched", () => {
  setNlpText("Ａ  B");
  render(<TextCleaningPage />);
  fireEvent.click(screen.getByText("保存与导入配方"));
  fireEvent.change(screen.getByLabelText("配方 JSON"), {
    target: { value: '{"version":1,"steps":[{"kind":"nfkc","enabled":true}]}' },
  });
  fireEvent.click(screen.getByRole("button", { name: "校验并导入 JSON" }));
  expect(screen.getByLabelText("清洗结果")).toHaveValue("A  B");
  expect(screen.getByLabelText("原文")).toHaveValue("Ａ  B");
  fireEvent.change(screen.getByLabelText("配方 JSON"), { target: { value: '{"version":9,"steps":[]}' } });
  fireEvent.click(screen.getByRole("button", { name: "校验并导入 JSON" }));
  expect(screen.getByRole("alert")).toHaveTextContent("version: 1");
  expect(screen.getByRole("checkbox", { name: "NFKC 规范化" })).toBeChecked();
});

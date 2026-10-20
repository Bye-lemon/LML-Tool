import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { CodePreview } from "@/components/ui/code-highlight";

afterEach(cleanup);

it("highlights JSON without changing the original text", () => {
  const text = '{"名称": "测试", "count": 2}';
  const { container } = render(<CodePreview text={text} />);
  expect(container.querySelector("code")?.textContent).toBe(text);
  expect(container.querySelector("code span")).not.toBeNull();
});

it("escapes unknown-language code instead of executing HTML", () => {
  const text = "<script>alert(1)</script>";
  const { container } = render(<CodePreview text={text} language="unknown-language" />);
  expect(container.querySelector("script")).toBeNull();
  expect(container.querySelector("code")?.textContent).toBe(text);
});

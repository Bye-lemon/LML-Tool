import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { mkdirSync, writeFileSync } from "node:fs";
import { Renderer as Baseline } from "./Baseline";
import { Renderer as Plain } from "./Plain";
import { Renderer as Candidate } from "./Candidate";
import { cases, streamCases } from "./cases";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const variants = { baseline: Baseline, plain: Plain, candidate: Candidate };
function snapshot(Renderer: typeof Baseline, source: string) {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(<Renderer source={source} />);
  host.querySelectorAll("style,.mmx-code-header").forEach((node) => node.remove());
  return {
    text: host.textContent?.replace(/\s+/g, " ").trim(),
    tables: host.querySelectorAll("table").length,
    checkboxes: [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].map((input) => ({
      checked: input.checked,
      disabled: input.disabled,
    })),
    deletions: host.querySelectorAll("del").length,
    links: [...host.querySelectorAll("a")].map((link) => ({
      text: link.textContent,
      href: link.getAttribute("href"),
      target: link.target,
      rel: link.rel,
    })),
    lists: host.querySelectorAll("ul,ol").length,
    code: [...host.querySelectorAll("pre code")].map((node) => node.textContent),
    scripts: host.querySelectorAll("script").length,
  };
}
it("records observed final-output differences for the requested Markdown corpus", () => {
  const matrix = Object.fromEntries(
    Object.entries(cases).map(([name, source]) => [
      name,
      Object.fromEntries(Object.entries(variants).map(([variant, Renderer]) => [variant, snapshot(Renderer, source)])),
    ]),
  );
  mkdirSync(".cache/mmx-markdown", { recursive: true });
  writeFileSync(".cache/mmx-markdown/behavior.json", JSON.stringify(matrix, null, 2));
  for (const Renderer of Object.values(variants)) {
    const data = snapshot(Renderer, cases.gfm);
    expect(data.tables).toBe(1);
    expect(data.checkboxes).toEqual([
      { checked: true, disabled: true },
      { checked: false, disabled: true },
    ]);
    expect(data.deletions).toBe(1);
    expect(data.lists).toBe(4);
    expect(data.text).toContain("第一行中文 第二行中文");
    for (const link of data.links) {
      expect(link.target).toBe("_blank");
      expect(link.rel).toBe("noreferrer");
    }
  }
  // Record the observed compatibility gap rather than silently changing parser behavior.
  expect(matrix.gfm.baseline.links.some((link) => link.href === "https://example.com/docs")).toBe(true);
  expect(matrix.gfm.candidate.links.some((link) => link.href === "https://example.com/docs")).toBe(false);
});
it("keeps unclosed stream prefixes safe and converges to the one-shot final document", () => {
  for (const source of streamCases) {
    for (const Renderer of [Plain, Candidate]) {
      const view = render(<Renderer source="" />);
      for (let i = 1; i <= source.length; i++) {
        view.rerender(<Renderer source={source.slice(0, i)} />);
        expect(view.container.querySelector("script")).toBeNull();
      }
      expect(view.container.innerHTML).toBe(renderToStaticMarkup(<Renderer source={source} />));
      view.unmount();
    }
  }
});
it("copies exact code content including the baseline terminal newline after highlighting", async () => {
  const write = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: write } });
  for (const Renderer of Object.values(variants)) {
    const view = render(<Renderer source={'```ts\nconst value = "中文";\n```'} />);
    fireEvent.click(screen.getByRole("button", { name: "复制代码" }));
    await screen.findByText("已复制");
    expect(write).toHaveBeenLastCalledWith('const value = "中文";\n');
    view.unmount();
  }
});
it("falls back to escaped plaintext for unknown languages and does not create executable links", () => {
  const { container } = render(<Candidate source={cases.fences + "\n\n" + cases.security} />);
  expect(container.querySelector("script")).toBeNull();
  expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
  const code = container.querySelector("code.language-unknown-language")!;
  expect(code.textContent).toBe("<script>alert('源码')</script>");
  expect(container.querySelectorAll("pre pre")).toHaveLength(0);
});

import { describe, expect, it } from "vitest";
import {
  renderGitHubMarkdown,
  rewriteGitHubImageUrl,
  rewriteGitHubLinkUrl,
  slugifyHeading,
} from "@/lib/github-markdown";

const baseCtx = {
  owner: "acme",
  repo: "demo",
  ref: "main",
  readmePath: "README.md",
  proxyDomain: "gh-proxy.org",
  knownReadmes: ["README.md", "README.zh-CN.md", "docs/README.md"],
};

describe("github-markdown renderer and sanitizer", () => {
  it("renders headings with deduplicated slugs, emphasis, snake_case safety, inline code, and highlighted fences", () => {
    const md = [
      "# Hello World",
      "",
      "## Hello World",
      "",
      "## Hello World",
      "",
      "Use `snake_case_name` and plain snake_case_name with **bold**, *italic*, ~~old~~, and ***both***.",
      "",
      "```ts",
      "const count = 42;",
      "```",
    ].join("\n");

    const { html } = renderGitHubMarkdown(md, baseCtx);
    const doc = new DOMParser().parseFromString(html, "text/html");
    const headings = Array.from(doc.querySelectorAll("h1, h2"));
    expect(headings.map((el) => el.getAttribute("data-heading-slug"))).toEqual([
      "hello-world",
      "hello-world-1",
      "hello-world-2",
    ]);
    expect(slugifyHeading("中文 标题 v2.0!")).toBe("中文-标题-v20");

    expect(doc.querySelector("p")?.textContent).toContain("snake_case_name");
    expect(doc.querySelectorAll("em")).toHaveLength(2);
    expect(doc.querySelector("strong")?.textContent).toBe("bold");
    expect(doc.querySelector("del")?.textContent).toBe("old");
    expect(doc.querySelector("pre.code-highlight code.language-ts")).not.toBeNull();
    expect(doc.querySelector("pre.code-highlight .th-keyword")?.textContent).toBe("const");
  });

  it("renders GFM tables with alignment, task lists, nested lists, and GitHub Alerts", () => {
    const md = [
      "| Name | Count | Align |",
      "| :--- | :---: | ---: |",
      "| Alpha | 1 | 10 |",
      "",
      "- [x] Done",
      "- [ ] Todo",
      "  - Nested item",
      "",
      "> [!NOTE]",
      "> Helpful info here.",
      "",
      "> [!WARNING]",
      "> Careful!",
    ].join("\n");

    const { html } = renderGitHubMarkdown(md, baseCtx);
    const doc = new DOMParser().parseFromString(html, "text/html");

    expect(doc.querySelector(".gh-md-table-wrap table")).not.toBeNull();
    const ths = Array.from(doc.querySelectorAll("th"));
    expect(ths.map((el) => el.getAttribute("align"))).toEqual(["left", "center", "right"]);

    const checkboxes = Array.from(doc.querySelectorAll('li.task-list-item input[type="checkbox"]'));
    expect(checkboxes).toHaveLength(2);
    expect(checkboxes[0].hasAttribute("checked")).toBe(true);
    expect(checkboxes[0].hasAttribute("disabled")).toBe(true);
    expect(checkboxes[1].hasAttribute("checked")).toBe(false);
    expect(doc.querySelector("li ul li")?.textContent?.trim()).toBe("Nested item");

    const note = doc.querySelector("blockquote.gh-md-alert-note");
    expect(note?.querySelector(".gh-md-alert-title")?.textContent).toBe("说明");
    expect(note?.textContent).toContain("Helpful info here.");
    expect(doc.querySelector("blockquote.gh-md-alert-warning .gh-md-alert-title")?.textContent).toBe("警告");
  });

  it("renders HTML blocks, details, badge links, and strips XSS payloads", () => {
    const md = [
      '<div align="center">',
      "[![Logo](./assets/logo.png#gh-dark-mode-only)](https://example.com)",
      "</div>",
      "",
      "<details>",
      "<summary>More info</summary>",
      "",
      "Inside **details**.",
      "",
      "</details>",
      "",
      '<script>alert("xss")</script>',
      '<iframe src="https://evil.example"></iframe>',
      '<img src="x" onerror="alert(1)" style="color:red" />',
      '<a href="javascript:alert(1)" onclick="alert(2)">Bad</a>',
    ].join("\n");

    const { html, acceleratedImageCount } = renderGitHubMarkdown(md, baseCtx);
    const doc = new DOMParser().parseFromString(html, "text/html");

    expect(doc.querySelector("script")).toBeNull();
    expect(doc.querySelector("iframe")).toBeNull();
    expect(doc.querySelector("[onerror]")).toBeNull();
    expect(doc.querySelector("[onclick]")).toBeNull();
    expect(doc.querySelector("[style]")).toBeNull();
    expect(doc.querySelector('a[href^="javascript:"]')).toBeNull();

    expect(doc.querySelector('div[align="center"] a img.gh-md-dark-only')).not.toBeNull();
    expect(doc.querySelector("details summary")?.textContent).toBe("More info");
    expect(doc.querySelector("details strong")?.textContent).toBe("details");
    expect(acceleratedImageCount).toBe(2);
  });

  it("rewrites GitHub image and link URLs cleanly", () => {
    const relImg = rewriteGitHubImageUrl("./img/banner.png", baseCtx);
    expect(relImg).toEqual({
      acceleratedUrl: "https://gh-proxy.org/https://raw.githubusercontent.com/acme/demo/main/img/banner.png",
      fallbackUrl: "https://raw.githubusercontent.com/acme/demo/main/img/banner.png",
      isAccelerated: true,
      themeClass: undefined,
    });

    const blobImg = rewriteGitHubImageUrl(
      "https://github.com/acme/demo/blob/main/shot.png?raw=true#gh-light-mode-only",
      baseCtx,
    );
    expect(blobImg.acceleratedUrl).toBe(
      "https://gh-proxy.org/https://raw.githubusercontent.com/acme/demo/main/shot.png",
    );
    expect(blobImg.themeClass).toBe("gh-md-light-only");

    expect(rewriteGitHubLinkUrl("#getting-started", baseCtx)).toEqual({
      href: "#getting-started",
      isAnchor: true,
    });
    expect(rewriteGitHubLinkUrl("./README.zh-CN.md", baseCtx)).toEqual({
      href: "https://github.com/acme/demo/blob/main/README.zh-CN.md",
      readmeTarget: "README.zh-CN.md",
    });
    expect(rewriteGitHubLinkUrl("docs/guide.md", baseCtx)).toEqual({
      href: "https://github.com/acme/demo/blob/main/docs/guide.md",
      readmeTarget: undefined,
    });
    expect(rewriteGitHubLinkUrl("javascript:alert(1)", baseCtx)).toEqual({
      href: "",
      isBlocked: true,
    });
  });

  it("extracts mermaid fenced blocks while stripping raw svg tags via DOMPurify", () => {
    const md = [
      "```mermaid",
      "flowchart LR",
      "  A[Start] --> B[Done]",
      "```",
      "",
      '<svg onload="alert(1)"><circle cx="5" cy="5" r="5" /></svg>',
    ].join("\n");

    const { html, mermaidBlocks } = renderGitHubMarkdown(md, baseCtx);
    const doc = new DOMParser().parseFromString(html, "text/html");

    expect(mermaidBlocks).toEqual(["flowchart LR\n  A[Start] --> B[Done]"]);
    expect(doc.querySelector('.gh-md-mermaid[data-mermaid-idx="0"]')).not.toBeNull();
    expect(doc.querySelector("svg")).toBeNull();
  });
});

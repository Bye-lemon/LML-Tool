import { marked } from "marked";
import DOMPurify from "dompurify";
import hljs from "highlight.js";

marked.setOptions({
  gfm: true,
  breaks: true,
  highlight(code, lang) {
    if (lang && hljs.getLanguage(lang)) {
      return hljs.highlight(code, { language: lang }).value;
    }
    return hljs.highlightAuto(code).value;
  },
});

function withLineNumbers(codeEl) {
  const raw = codeEl.textContent || "";
  const lines = raw.replace(/\n$/, "").split("\n");
  // IMPORTANT:
  // 用 textContent 构建 DOM，避免把代码行内容（包含 &, <, >, " 等）直接拼进 innerHTML
  // 导致 HTML 结构被破坏或潜在注入风险。
  while (codeEl.firstChild) codeEl.removeChild(codeEl.firstChild);

  const frag = document.createDocumentFragment();
  for (const [idx, line] of lines.entries()) {
    const outer = document.createElement("span");
    outer.className = "chat-code-line";

    const ln = document.createElement("span");
    ln.className = "chat-code-ln";
    ln.textContent = String(idx + 1);

    const tx = document.createElement("span");
    tx.className = "chat-code-tx";
    tx.textContent = line || " ";

    outer.appendChild(ln);
    outer.appendChild(tx);
    frag.appendChild(outer);
  }
  codeEl.appendChild(frag);
}

function applyCodeSettings(root, settings) {
  const blocks = root.querySelectorAll("pre > code");
  for (const code of blocks) {
    if (settings.code_line_numbers) {
      withLineNumbers(code);
    }
    const pre = code.parentElement;
    if (!settings.code_wrap) {
      pre.classList.add("chat-code-nowrap");
    }
    const lineCount = (code.textContent || "").split("\n").length;
    if (settings.code_collapsible && lineCount > 18) {
      const details = document.createElement("details");
      details.className = "chat-code-details";
      const summary = document.createElement("summary");
      summary.textContent = `代码块（${lineCount} 行）`;
      pre.replaceWith(details);
      details.appendChild(summary);
      details.appendChild(pre);
    }
  }
}

function wrapMarkdownTables(root) {
  const tables = root.querySelectorAll("table");
  for (const table of tables) {
    const parent = table.parentElement;
    if (!parent || parent.classList.contains("chat-md-table-wrap")) continue;
    const wrap = document.createElement("div");
    wrap.className = "chat-md-table-wrap";
    table.replaceWith(wrap);
    wrap.appendChild(table);
  }
}

export function renderMessageHtml(content, settings) {
  const parsed = marked.parse(content || "");
  const sanitized = DOMPurify.sanitize(parsed, {
    USE_PROFILES: { html: true },
  });
  const wrap = document.createElement("div");
  wrap.className = "chat-md";
  wrap.innerHTML = sanitized;
  wrapMarkdownTables(wrap);
  applyCodeSettings(wrap, settings || {});
  return wrap.innerHTML;
}

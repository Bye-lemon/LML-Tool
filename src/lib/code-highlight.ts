import { createHighlighter } from "@tanstack/highlight/core";
import { createTanStackMarkdownHighlighter } from "@tanstack/highlight/markdown";
import { plaintext } from "@tanstack/highlight/languages/plaintext";
import { ts } from "@tanstack/highlight/languages/ts";
import { tsx } from "@tanstack/highlight/languages/tsx";
import { js } from "@tanstack/highlight/languages/js";
import { json } from "@tanstack/highlight/languages/json";
import { css } from "@tanstack/highlight/languages/css";
import { html } from "@tanstack/highlight/languages/html";
import { rust } from "@tanstack/highlight/languages/rust";
import { python } from "@tanstack/highlight/languages/python";
import { shell } from "@tanstack/highlight/languages/shell";
export const highlighter = createHighlighter({
  languages: [plaintext, ts, tsx, js, json, css, html, rust, python, shell],
});
export const highlightCode = createTanStackMarkdownHighlighter(highlighter);

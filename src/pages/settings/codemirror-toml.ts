import { StreamLanguage, syntaxHighlighting, defaultHighlightStyle, HighlightStyle } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { toml } from "@codemirror/legacy-modes/mode/toml";

/** config.toml 等 TOML 原文编辑器的语法高亮 */
export const tomlLanguage = StreamLanguage.define(toml);

export const lightSyntaxHighlighting = syntaxHighlighting(defaultHighlightStyle, { fallback: true });

export const draculaSyntaxHighlighting = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.comment, color: "#a0abd0", fontStyle: "italic" },
    { tag: [tags.keyword, tags.operator], color: "#ff79c6" },
    { tag: [tags.string, tags.special(tags.string)], color: "#f1fa8c" },
    { tag: [tags.number, tags.bool, tags.null, tags.atom], color: "#bd93f9" },
    { tag: [tags.propertyName, tags.definition(tags.variableName)], color: "#8be9fd" },
    { tag: [tags.typeName, tags.className], color: "#50fa7b" },
    { tag: [tags.punctuation, tags.variableName], color: "#f8f8f2" },
    { tag: tags.invalid, color: "#ff5555", textDecoration: "underline" },
  ]),
);

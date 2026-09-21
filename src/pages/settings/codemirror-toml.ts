import { StreamLanguage, syntaxHighlighting, defaultHighlightStyle, HighlightStyle } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { toml } from "@codemirror/legacy-modes/mode/toml";

/** config.toml 等 TOML 原文编辑器的语法高亮 */
export const tomlLanguage = StreamLanguage.define(toml);

export const lightSyntaxHighlighting = syntaxHighlighting(defaultHighlightStyle, { fallback: true });

export const fluentDarkSyntaxHighlighting = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.comment, color: "#9d9d9d", fontStyle: "italic" },
    { tag: [tags.keyword, tags.operator], color: "#dba8f5" },
    { tag: [tags.string, tags.special(tags.string)], color: "#fce100" },
    { tag: [tags.number, tags.bool, tags.null, tags.atom], color: "#60cdff" },
    { tag: [tags.propertyName, tags.definition(tags.variableName)], color: "#75d5ff" },
    { tag: [tags.typeName, tags.className], color: "#6ccb5f" },
    { tag: [tags.punctuation, tags.variableName], color: "#ffffff" },
    { tag: tags.invalid, color: "#ff99a4", textDecoration: "underline" },
  ]),
);

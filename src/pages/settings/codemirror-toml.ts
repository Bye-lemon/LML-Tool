import { StreamLanguage, syntaxHighlighting, defaultHighlightStyle } from "@codemirror/language";
import { toml } from "@codemirror/legacy-modes/mode/toml";

/** config.toml 等 TOML 原文编辑器的语法高亮 */
export const tomlLanguage = StreamLanguage.define(toml);

export const lightSyntaxHighlighting = syntaxHighlighting(defaultHighlightStyle, { fallback: true });

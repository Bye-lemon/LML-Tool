/**
 * Raw TOML editor (CodeMirror).
 */
import CodeMirror from "codemirror";
import "codemirror/mode/toml/toml";
import "codemirror/lib/codemirror.css";
import "codemirror/theme/dracula.css";
import { parseTomlSafe, stringifyToml } from "./toml.js";

export { parseTomlSafe, stringifyToml };

/** 创建 Raw 编辑器（CodeMirror + TOML 高亮） */
export function createRawEditor(container, options = {}) {
  const wrap = document.createElement("div");
  wrap.className = "config-raw-wrap";
  container.appendChild(wrap);

  const isDark = document.documentElement.getAttribute("data-theme") === "dark";
  const skin = document.documentElement.getAttribute("data-skin") || "industrial";
  const cmTheme = isDark || skin === "dracula" ? "dracula" : "default";
  const editor = CodeMirror(wrap, {
    mode: "text/x-toml",
    lineNumbers: true,
    lineWrapping: true,
    indentUnit: 2,
    tabSize: 2,
    theme: cmTheme,
    value: options.initialValue || "",
    ...options.cmOptions,
  });

  return {
    getValue: () => editor.getValue(),
    setValue: (v) => editor.setValue(v || ""),
    focus: () => editor.focus(),
    setTheme: (theme) => {
      const skin = document.documentElement.getAttribute("data-skin") || "industrial";
      editor.setOption("theme", theme === "dark" || skin === "dracula" ? "dracula" : "default");
    },
    destroy: () => {
      editor.toTextArea?.();
      wrap.remove();
    },
  };
}


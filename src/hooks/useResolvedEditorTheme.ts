import { useEffect, useState } from "react";

export type EditorThemeMode = "light" | "dark";

/** CodeMirror / 编辑器应使用的亮暗主题（与 app 主题一致） */
export function resolveEditorTheme(): EditorThemeMode {
  const isDark =
    document.documentElement.classList.contains("dark") ||
    document.documentElement.getAttribute("data-theme") === "dark";
  return isDark ? "dark" : "light";
}

export function useResolvedEditorTheme(): EditorThemeMode {
  const [theme, setTheme] = useState<EditorThemeMode>(() => resolveEditorTheme());

  useEffect(() => {
    const sync = () => setTheme(resolveEditorTheme());
    sync();
    document.addEventListener("lml-theme-change", sync);
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", sync);
    return () => {
      document.removeEventListener("lml-theme-change", sync);
      mq.removeEventListener("change", sync);
    };
  }, []);

  return theme;
}

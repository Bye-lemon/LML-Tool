import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

import { THEME_KEY, syncThemeColorMeta } from "@/lib/tools";
import type { ThemeMode } from "@/lib/tools-constants";

type ResolvedTheme = "light" | "dark";

export interface ThemeContextValue {
  theme: ThemeMode;
  resolvedTheme: ResolvedTheme;
  setTheme: (theme: string) => void;
}

const DEFAULT_THEME_CONTEXT: ThemeContextValue = {
  theme: "system",
  resolvedTheme: "light",
  setTheme: () => {},
};

const ThemeContext = createContext<ThemeContextValue>(DEFAULT_THEME_CONTEXT);

function isThemeMode(value: unknown): value is ThemeMode {
  return value === "light" || value === "dark" || value === "system";
}

function readStoredTheme(): ThemeMode {
  try {
    const raw = window.localStorage.getItem(THEME_KEY);
    return isThemeMode(raw) ? raw : "system";
  } catch {
    return "system";
  }
}

function getSystemTheme(): ResolvedTheme {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return "light";
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyDocumentTheme(resolved: ResolvedTheme, disableTransition: boolean) {
  const root = document.documentElement;
  let style: HTMLStyleElement | null = null;
  if (disableTransition) {
    style = document.createElement("style");
    style.textContent = "*,*::before,*::after{transition:none!important}";
    document.head.appendChild(style);
  }
  root.classList.remove("light", "dark");
  root.classList.add(resolved);
  root.setAttribute("data-theme", resolved);
  syncThemeColorMeta(resolved);
  document.dispatchEvent(new CustomEvent("lml-theme-change", { detail: { theme: resolved } }));
  if (style) {
    // Force style recalculation before restoring transitions.
    void window.getComputedStyle(document.body);
    requestAnimationFrame(() => {
      style?.remove();
    });
  }
}

/**
 * 轻量本地主题上下文：替代面向 Next.js SSR 的 `next-themes`。
 * 保留 `class`、`data-theme`、`meta[name="theme-color"]` 与 `lml-theme-change` 事件契约。
 */
export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}

interface AppThemeContextValue {
  setThemeMode: (mode: ThemeMode) => void;
}

const AppThemeContext = createContext<AppThemeContextValue | null>(null);

export function useAppTheme() {
  const ctx = useContext(AppThemeContext);
  if (!ctx) throw new Error("useAppTheme must be used within ThemeProvider");
  return ctx;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>(() =>
    typeof window === "undefined" ? "system" : readStoredTheme(),
  );
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(getSystemTheme);

  const resolvedTheme: ResolvedTheme = theme === "system" ? systemTheme : theme;

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (event: MediaQueryListEvent) => {
      setSystemTheme(event.matches ? "dark" : "light");
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== THEME_KEY) return;
      setThemeState(isThemeMode(event.newValue) ? event.newValue : "system");
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    applyDocumentTheme(resolvedTheme, true);
  }, [resolvedTheme]);

  const setTheme = useCallback((next: string) => {
    if (!isThemeMode(next)) return;
    setThemeState(next);
    try {
      window.localStorage.setItem(THEME_KEY, next);
    } catch {
      // Ignore storage quota or access errors.
    }
  }, []);

  const themeValue: ThemeContextValue = { theme, resolvedTheme, setTheme };
  const appValue: AppThemeContextValue = { setThemeMode: setTheme };

  return (
    <ThemeContext.Provider value={themeValue}>
      <AppThemeContext.Provider value={appValue}>{children}</AppThemeContext.Provider>
    </ThemeContext.Provider>
  );
}

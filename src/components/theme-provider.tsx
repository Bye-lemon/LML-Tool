import { createContext, useContext, useEffect, type ReactNode } from "react";
import { ThemeProvider as NextThemesProvider, useTheme } from "next-themes";
import { THEME_KEY, syncThemeColorMeta } from "@/lib/tools";
import type { ThemeMode } from "@/lib/tools-constants";

function ThemeBridge() {
  const { resolvedTheme } = useTheme();

  useEffect(() => {
    if (resolvedTheme !== "light" && resolvedTheme !== "dark") return;
    document.documentElement.setAttribute("data-theme", resolvedTheme);
    syncThemeColorMeta(resolvedTheme);
    document.dispatchEvent(new CustomEvent("lml-theme-change", { detail: { theme: resolvedTheme } }));
  }, [resolvedTheme]);

  return null;
}

interface AppThemeContextValue {
  setThemeMode: (mode: ThemeMode) => void;
}

const AppThemeContext = createContext<AppThemeContextValue | null>(null);

function AppThemeContextProvider({ children }: { children: ReactNode }) {
  const { setTheme } = useTheme();

  const value: AppThemeContextValue = {
    setThemeMode: (mode) => {
      setTheme(mode);
    },
  };

  return <AppThemeContext.Provider value={value}>{children}</AppThemeContext.Provider>;
}

export function useAppTheme() {
  const ctx = useContext(AppThemeContext);
  if (!ctx) throw new Error("useAppTheme must be used within ThemeProvider");
  return ctx;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  return (
    <NextThemesProvider attribute="class" defaultTheme="dark" enableSystem storageKey={THEME_KEY} disableTransitionOnChange>
      <ThemeBridge />
      <AppThemeContextProvider>{children}</AppThemeContextProvider>
    </NextThemesProvider>
  );
}

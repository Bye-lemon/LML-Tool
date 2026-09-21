import { useEffect, useRef } from "react";
import { useTheme } from "next-themes";
import { listen } from "@tauri-apps/api/event";
import { setWindowBackdrop } from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools-constants";
import { getWindowsPreferences } from "@/lib/windows-native";
import { APPEARANCE_CHANGED, applyAccent, loadAccentMode } from "@/lib/windows-appearance";

/** Opens the shell's transparent layers only after native Mica is available. */
export function MicaBackdrop() {
  const { resolvedTheme } = useTheme();
  const pending = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    if (!isTauriRuntime() || (resolvedTheme !== "dark" && resolvedTheme !== "light")) return;

    const root = document.documentElement;
    const contrast = window.matchMedia("(forced-colors: active)");
    const reducedTransparency = window.matchMedia("(prefers-reduced-transparency: reduce)");
    let disposed = false;
    let revision = 0;

    const sync = () => {
      const current = ++revision;
      if (contrast.matches || reducedTransparency.matches) {
        delete root.dataset.windowBackdrop;
        applyAccent(null, resolvedTheme === "dark");
      }
      // Serialize native updates so rapid theme changes cannot finish out of order.
      pending.current = pending.current.then(async () => {
        if (disposed || current !== revision) return;
        try {
          const preferences = await getWindowsPreferences().catch(() => null);
          if (disposed || current !== revision) return;
          if (preferences) {
            const solid =
              contrast.matches ||
              reducedTransparency.matches ||
              preferences.highContrast ||
              !preferences.transparency ||
              preferences.batterySaver;
            if (solid) delete root.dataset.windowBackdrop;
            root.dataset.windowsReducedMotion = String(!preferences.animations);
            root.dataset.windowsScrollbars = preferences.autoHideScrollbars ? "auto" : "always";
            root.style.setProperty("--system-text-scale", String(preferences.textScale));
            applyAccent(
              !contrast.matches && !preferences.highContrast && loadAccentMode() === "system"
                ? preferences.accent
                : null,
              resolvedTheme === "dark",
            );
          }
          const active = await setWindowBackdrop(
            resolvedTheme === "dark",
            !contrast.matches && !reducedTransparency.matches,
          );
          if (disposed || current !== revision) return;
          if (active) root.dataset.windowBackdrop = "mica";
          else delete root.dataset.windowBackdrop;
        } catch (error) {
          if (disposed || current !== revision) return;
          delete root.dataset.windowBackdrop;
          console.warn("Mica unavailable; using an opaque window background.", error);
        }
      });
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") sync();
    };

    sync();
    const unlisten = listen("windows-preferences-changed", sync).catch(() => () => {});
    window.addEventListener(APPEARANCE_CHANGED, sync);
    contrast.addEventListener("change", sync);
    reducedTransparency.addEventListener("change", sync);
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      disposed = true;
      void unlisten.then((off) => off());
      window.removeEventListener(APPEARANCE_CHANGED, sync);
      contrast.removeEventListener("change", sync);
      reducedTransparency.removeEventListener("change", sync);
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", onVisible);
      delete root.dataset.windowBackdrop;
      applyAccent(null, resolvedTheme === "dark");
    };
  }, [resolvedTheme]);

  return null;
}

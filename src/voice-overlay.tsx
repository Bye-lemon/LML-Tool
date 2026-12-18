import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@/components/theme-provider";
import VoiceOverlayPage from "@/pages/VoiceOverlayPage";
import "./index.css";
import { applyMotionTokens } from "@/lib/motion-tokens";

applyMotionTokens();

createRoot(document.getElementById("app")!).render(
  <StrictMode>
    <ThemeProvider>
      <VoiceOverlayPage />
    </ThemeProvider>
  </StrictMode>,
);

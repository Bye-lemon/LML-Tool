import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "@/components/theme-provider";
import VoiceOverlayPage from "@/pages/VoiceOverlayPage";
import "./index.css";
import { applyMotionTokens } from "@/lib/motion-tokens";

applyMotionTokens();

createRoot(document.getElementById("app")!).render(
  <StrictMode>
    <QueryClientProvider client={new QueryClient()}>
      <ThemeProvider>
        <VoiceOverlayPage />
      </ThemeProvider>
    </QueryClientProvider>
  </StrictMode>,
);

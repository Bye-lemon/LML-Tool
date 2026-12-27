import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/tooltip";
import TrayPopoverPage from "@/pages/TrayPopoverPage";
import "./index.css";
import { applyMotionTokens } from "@/lib/motion-tokens";

applyMotionTokens();

createRoot(document.getElementById("app")!).render(
  <StrictMode>
    <TooltipProvider delayDuration={400}>
      <TrayPopoverPage />
    </TooltipProvider>
  </StrictMode>,
);

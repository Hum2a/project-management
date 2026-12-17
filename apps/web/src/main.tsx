import { VisualEffects } from "@/components/visual-effects";
import { ClickSpark } from "@/components/react-bits";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "next-themes";
import { App } from "@/App";
import { ThemePreferencesProvider } from "@/components/theme-preferences-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import "@/index.css";
import "@/components/react-bits/effects.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing root");

createRoot(root).render(
  <StrictMode>
    <ThemeProvider attribute="class" defaultTheme="dark" enableSystem storageKey="pm-theme">
      <ThemePreferencesProvider>
        <TooltipProvider>
          <VisualEffects>
            <App />
            <ClickSpark />
            <Toaster />
          </VisualEffects>
        </TooltipProvider>
      </ThemePreferencesProvider>
    </ThemeProvider>
  </StrictMode>,
);
